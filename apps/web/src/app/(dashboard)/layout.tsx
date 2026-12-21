import SiteRoot from "../SiteRoot";
import DashboardLayout from "./DashboardLayout";
export { metadata } from "../SiteRoot";

export default function Layout({children}: {children: React.ReactNode}) {
  return <SiteRoot><DashboardLayout>{children}</DashboardLayout></SiteRoot>;
}
