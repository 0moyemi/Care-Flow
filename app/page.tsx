import CareFlowDashboard from "@/components/CareFlowDashboard";
import { loadRegions } from "@/lib/loadData";

export default function HomePage() {
  const regions = loadRegions();
  return <CareFlowDashboard regions={regions} />;
}
