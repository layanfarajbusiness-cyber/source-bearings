import Image from 'next/image';

export function Brand({ href = '/' }: { href?: string }) {
  return (
    <a className="pc-brand-lockup" href={href}>
      <Image src="/source-bearings-mark.svg" alt="" width={28} height={28} />
      <span>Source Bearings</span>
    </a>
  );
}
