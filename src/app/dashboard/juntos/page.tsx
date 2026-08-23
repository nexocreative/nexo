import { requireUserId, getGrupos } from "@/lib/data/queries";
import { getFreeAiTrialRemaining } from "@/lib/billing";
import { JuntosView } from "@/components/dashboard/juntos-view";

export default async function JuntosPage() {
  const userId = await requireUserId();
  const [data, aiTrial] = await Promise.all([
    getGrupos(userId),
    getFreeAiTrialRemaining(userId),
  ]);

  return <JuntosView data={data} currentUserId={userId} aiTrial={aiTrial} />;
}
