import Link from "next/link";
import Image from "next/image";
import { ChatLink } from "./ChatLink";
import { SiteHeader } from "./SiteHeader";

export function CampaignLanding({credit=false}:{credit?:boolean}) {
  const quote = process.env.NEXT_PUBLIC_CUSTOMER_REVIEW;
  const author = process.env.NEXT_PUBLIC_REVIEW_AUTHOR;
  return <>
    <SiteHeader />
    <main className="mx-auto max-w-6xl px-5 py-8 md:py-16">
      <section className="grid overflow-hidden rounded-3xl bg-emerald-950 text-white md:grid-cols-2">
        <div className="px-6 py-10 md:p-12">
          <h1 className="text-4xl font-bold tracking-tight md:text-5xl">{credit ? "Plan your grocery payments" : "Fill your basket. Pick up locally."}</h1>
          <p className="my-6 leading-7 text-emerald-50">{credit ? "Explore payment plans for everyday groceries. Check the fees and repayment schedule before applying. Credit is subject to review and approval." : "Browse staples and family bundles, compare prices and choose a pickup centre at checkout. New shoppers must submit a profile before placing an order, including pay-now orders."}</p>
          <Link className="inline-block rounded-xl bg-amber-300 px-6 py-4 font-bold text-emerald-950" href={credit?"/apply":"/marketplace"}>{credit?"Start my application":"Shop groceries"} →</Link>
          <Link className="mt-5 block text-sm underline" href={credit?"/#plans":"/marketplace?category=Bundles"}>{credit?"Compare payment plans":"See family bundles"}</Link>
        </div>
        <div className="relative min-h-56"><Image src="/homepage-groceries.png" fill priority sizes="(max-width:768px) 100vw, 550px" alt="Grocery selection" className="object-cover" /></div>
      </section>
      <div className="mt-6 flex flex-wrap gap-5 text-sm"><Link href="/#help">Frequently asked questions</Link><ChatLink /></div>
      {quote && author && <figure className="mt-6 rounded-2xl bg-green-50 p-6 text-green-950">
        <blockquote className="text-lg">“{quote}”</blockquote>
        <figcaption className="mt-2 text-sm font-semibold">{author}</figcaption>
      </figure>}
      <p className="mt-5 text-sm text-gray-600">Orders are reviewed before pickup. Never share your password, transaction code or identity documents in chat.</p>
    </main>
  </>;
}
