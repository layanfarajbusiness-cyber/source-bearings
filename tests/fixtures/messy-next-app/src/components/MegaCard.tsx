"use client";

import { useEffect, useState } from "react";

export function MegaCard(props: any) {
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [c, setC] = useState("");
  const [d, setD] = useState("");
  const [e, setE] = useState("");
  const [items, setItems] = useState<any[]>([]);

  console.log("MegaCard props", props);

  useEffect(() => {
    fetch("/api/users")
      .then((r) => r.json())
      .then(setItems);
  }, []);

  function doEverything(item: any) {
    if (item.type === "a") return item.a + a;
    if (item.type === "b") return item.b + b;
    if (item.type === "c") return item.c + c;
    if (item.type === "d") return item.d + d;
    if (item.type === "e") return item.e + e;
    return "unknown";
  }

  return (
    <section>
      <div onClick={() => setA("x")}>click me</div>
      <div onClick={() => setB("y")}>click me too</div>
      {items.map((item: any, index: number) => (
        <div key={index}>{doEverything(item)}</div>
      ))}
    </section>
  );
}
