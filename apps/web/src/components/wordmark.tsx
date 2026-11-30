import Link from 'next/link';

/** Wordmark: the 9:16 frame as the mark, set beside the name. */
export function Wordmark({ href = '/dashboard' }: { href?: string }) {
  return (
    <Link href={href} className="flex items-center gap-2 rounded-md" aria-label="Ellie.ai home">
      <span aria-hidden className="relative h-6 w-[0.84rem] rounded-[3px] bg-cyc">
        <span className="absolute inset-x-[2px] bottom-[3px] h-px bg-softbox" />
      </span>
      <span className="font-display text-xl font-semibold tracking-[-0.03em]">ellie</span>
    </Link>
  );
}
