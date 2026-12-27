import { BadGatewayException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, desc, eq, inArray, isNull, ne, notExists, sql } from "drizzle-orm";
import { applicantProfiles, auditLogs, kycDocuments, kycEvents, orders, users, type Db } from "@farmermarket/db";
import { DB } from "../../db/db.module";
import { ID_DOC_KINDS, MISSING_ID_LABEL, missingProfileFields } from "../kyc/requirements";
import { EmailService } from "../notifications/email.service";
import { emails } from "../notifications/templates";

const DAY_MS = 24 * 60 * 60 * 1000;
const EMAILED = "application.unfinished_emailed";
const DO_NOT_EMAIL = "application.do_not_email";

export interface UnfinishedApplication {
  userId: string;
  fullName: string;
  email: string | null;
  phone: string;
  startedAt: Date;
  verifiedAt: Date | null;
  updatedAt: Date;
  /** What they still have to give us. Empty = they only have to press Submit. */
  missing: string[];
  timesEmailed: number;
  lastEmailedAt: Date | null;
  doNotEmail: boolean;
}

/**
 * People who created an account on /apply and never submitted it. They aren't
 * in the verification queue, so this is where staff see them, see what's
 * missing, and decide whether to email. Nothing here sends by itself.
 */
@Injectable()
export class UnfinishedApplicationsService {
  /** People being emailed right now, so a double click can't send twice. */
  private readonly sending = new Set<string>();

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly email: EmailService,
  ) {}

  async list(userId?: string, firstOrder = false): Promise<UnfinishedApplication[]> {
    const rows = await this.db
      .select({ profile: applicantProfiles })
      .from(applicantProfiles)
      .innerJoin(users, eq(users.id, applicantProfiles.userId))
      .where(
        and(
          eq(applicantProfiles.verificationStatus, firstOrder ? "verified" : "unverified"),
          firstOrder ? notExists(this.db.select({ id: orders.id }).from(orders)
            .where(eq(orders.userId, applicantProfiles.userId))) : isNull(applicantProfiles.submittedAt),
          isNull(users.deactivatedAt),
          userId ? eq(applicantProfiles.userId, userId) : undefined,
        ),
      )
      .orderBy(desc(applicantProfiles.createdAt));
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.profile.userId);

    const idDocs = await this.db
      .select({ userId: kycDocuments.userId })
      .from(kycDocuments)
      .where(
        and(
          inArray(kycDocuments.userId, ids),
          inArray(kycDocuments.kind, [...ID_DOC_KINDS]),
          ne(kycDocuments.status, "superseded"),
          ne(kycDocuments.status, "rejected"),
        ),
      );
    const withId = new Set(idDocs.map((d) => d.userId));
    const history = await this.db
      .select({ userId: auditLogs.targetId, action: auditLogs.action, at: auditLogs.createdAt })
      .from(auditLogs)
      .where(and(inArray(auditLogs.action, [EMAILED, DO_NOT_EMAIL]), inArray(auditLogs.targetId, ids)))
      .orderBy(desc(auditLogs.createdAt));

    return rows.map(({ profile: p }) => {
      const mine = history.filter((h) => h.userId === p.userId);
      const sent = mine.filter((h) => h.action === EMAILED);
      return {
        userId: p.userId,
        fullName: p.fullName,
        email: p.email,
        phone: p.phone,
        startedAt: p.createdAt,
        verifiedAt: p.verifiedAt,
        updatedAt: p.updatedAt,
        missing: firstOrder ? [] : [...missingProfileFields(p), ...(withId.has(p.userId) ? [] : [MISSING_ID_LABEL])],
        timesEmailed: sent.length,
        lastEmailedAt: sent[0]?.at ?? null,
        doNotEmail: mine.some((h) => h.action === DO_NOT_EMAIL),
      };
    });
  }

  /**
   * How the reminders to finish an application are doing. "Submitted after"
   * means they pressed Submit later than their first reminder; it can't prove
   * the email is the reason. Shopping-help emails aren't counted.
   */
  async results() {
    const firstEmails = this.db
      .select({
        userId: auditLogs.targetId,
        sent: sql<number>`count(*)`.as("sent"),
        firstAt: sql<Date>`min(${auditLogs.createdAt})`.as("first_at"),
      })
      .from(auditLogs)
      .where(and(eq(auditLogs.action, EMAILED), sql`${auditLogs.metadata}->>'firstOrder' is distinct from 'true'`))
      .groupBy(auditLogs.targetId)
      .as("first_emails");
    const [totals] = await this.db
      .select({
        emailsSent: sql<number>`coalesce(sum(${firstEmails.sent}), 0)::int`,
        peopleEmailed: sql<number>`count(*)::int`,
        submittedAfter: sql<number>`count(*) filter (where exists (
          select 1 from ${kycEvents} where ${kycEvents.userId}::text = ${firstEmails.userId}
            and ${kycEvents.toStatus} = 'submitted' and ${kycEvents.createdAt} > ${firstEmails.firstAt}))::int`,
      })
      .from(firstEmails);
    return totals;
  }

  /** A staff member chose to email this one person. */
  async sendEmail(userId: string, staffId: string, firstOrder = false) {
    if (this.sending.has(userId)) throw new ConflictException("This email is already being sent");
    this.sending.add(userId);
    try {
      // Re-read, rather than trust the page: they may have submitted since.
      const [person] = await this.list(userId, firstOrder);
      if (!person) throw new NotFoundException("This person has submitted, ordered, or left this list");
      if (person.doNotEmail) throw new ConflictException("This person asked not to be emailed");
      if (!person.email) throw new ConflictException("There's no email address for this person");
      if (person.lastEmailedAt && Date.now() - person.lastEmailedAt.getTime() < DAY_MS) {
        throw new ConflictException("This person was already emailed in the last 24 hours");
      }
      const accepted = await this.email.send({
        to: person.email,
        ...(firstOrder ? emails.firstOrderHelp(person.fullName) : emails.applicationUnfinished(person.fullName, {
          hasId: person.missing.length === 0,
          missing: person.missing,
        })),
      });
      if (!accepted) throw new BadGatewayException("The email wasn't accepted for sending. Nothing was recorded.");
      await this.db.insert(auditLogs).values({
        actorStaffId: staffId,
        action: EMAILED,
        targetType: "user",
        targetId: userId,
        metadata: { firstOrder, missing: person.missing },
      });
      return { sent: true as const };
    } finally {
      this.sending.delete(userId);
    }
  }

  /** The person asked us not to email them about this. */
  async markDoNotEmail(userId: string, staffId: string) {
    const [user] = await this.db.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1);
    if (!user) throw new NotFoundException("Customer not found");
    await this.db
      .insert(auditLogs)
      .values({ actorStaffId: staffId, action: DO_NOT_EMAIL, targetType: "user", targetId: userId });
    return { doNotEmail: true as const };
  }
}
