import { SiteRoot } from "../SiteRoot";

export { metadata } from "../SiteRoot";

export default function Layout({children}: {children: React.ReactNode}) {
  return <SiteRoot home>{children}</SiteRoot>;
}
