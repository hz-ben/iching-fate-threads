import { notFound } from 'next/navigation';
import { OptionCPreview } from '@/components/storybook/OptionCPreview';

export default function DevStorybookPage() {
  if (process.env.NODE_ENV === 'production') {
    notFound();
  }

  return <OptionCPreview />;
}
