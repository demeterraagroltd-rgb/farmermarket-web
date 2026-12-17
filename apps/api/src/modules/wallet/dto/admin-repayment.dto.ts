import { ApiProperty } from "@nestjs/swagger";
import { z } from "zod";

// Staff record money received outside the app (a Recova deduction we never got
// a webhook for, a bank transfer, cash). No transaction PIN — that is the
// customer's, and staff act on their own authority, which the audit log records.
const note = z
  .string()
  .trim()
  .min(3, "Add a note saying how you know it was paid (e.g. the Recova reference)")
  .max(500);

export const adminRecordRepaymentSchema = z.object({
  amountNaira: z.number().positive(),
  note,
});
export type AdminRecordRepaymentInput = z.infer<typeof adminRecordRepaymentSchema>;

export class AdminRecordRepaymentDto implements AdminRecordRepaymentInput {
  @ApiProperty()
  amountNaira!: number;

  @ApiProperty({ description: "How staff know it was paid, e.g. a Recova or bank reference" })
  note!: string;
}

export const adminSettleCreditSchema = z.object({ note });
export type AdminSettleCreditInput = z.infer<typeof adminSettleCreditSchema>;

export class AdminSettleCreditDto implements AdminSettleCreditInput {
  @ApiProperty({ description: "How staff know it was paid, e.g. a Recova or bank reference" })
  note!: string;
}
