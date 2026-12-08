import { calculateTotal } from "../lib/calculate-total";

export default function Page() {
  return <main>Total: {calculateTotal([10, 20, 30])}</main>;
}
