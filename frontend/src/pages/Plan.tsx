import PlanUpgrade from '../components/PlanUpgrade';
import { PageHeader } from '../components/ui';

export default function Plan() {
  return (
    <div className="page">
      <PageHeader
        title="Plan & upgrade"
        subtitle="Free, Pro and Plus tiers. Live Stripe Checkout is used when Stripe keys are configured on the backend."
      />
      <PlanUpgrade />
    </div>
  );
}
