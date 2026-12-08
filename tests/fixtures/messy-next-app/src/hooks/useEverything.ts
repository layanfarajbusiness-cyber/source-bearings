import { useEffect, useState } from "react";

export function useEverything() {
  const [data, setData] = useState<any>(null);

  useEffect(() => {
    fetch("/api/users")
      .then((r) => r.json())
      .then((json) => setData(json));
  }, []);

  return data;
}
