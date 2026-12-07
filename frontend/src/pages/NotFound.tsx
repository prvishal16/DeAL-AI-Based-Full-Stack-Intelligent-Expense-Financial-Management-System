import { Link } from 'react-router-dom';
import { SearchX } from 'lucide-react';
import { EmptyState, PageHeader, SectionCard } from '../components/ui';

export default function NotFound() {
  return <div className="page">
      <PageHeader title="Page not found" subtitle="This address does not match a page in DeAl." />
      <SectionCard>
        <EmptyState
          icon={<SearchX size={24} />}
          title="This page does not exist"
          text="Check the address or return to the dashboard."
          action={<Link to="/" className="button button-primary">Go to dashboard</Link>}
        />
      </SectionCard>
    </div>;
}
