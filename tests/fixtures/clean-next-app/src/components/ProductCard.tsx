type ProductCardProps = {
  title: string;
  description: string;
};

export function ProductCard({ title, description }: ProductCardProps) {
  return (
    <article aria-label={title}>
      <h2>{title}</h2>
      <p>{description}</p>
    </article>
  );
}
