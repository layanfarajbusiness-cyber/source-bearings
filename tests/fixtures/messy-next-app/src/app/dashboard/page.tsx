import { useEffect, useState } from "react";
import fs from "node:fs";
import { getUsersFromDatabase } from "@/lib/db";

export default function DashboardPage() {
  const [users, setUsers] = useState<any[]>([]);
  const [count, setCount] = useState(0);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<any>(null);
  const [debug, setDebug] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<any>(null);

  // TODO: clean this later
  // const oldBrokenCode = fetch("/api/old-users").then(r => r.json());

  console.log("debug dashboard", users);

  useEffect(() => {
    fetch("/api/users")
      .then((response) => response.json())
      .then((data) => setUsers(data));
  }, []);

  function doTooMuch(input: any, flag: boolean, mode: string, countValue: number, extra: any) {
    if (flag) {
      if (mode === "a") return input.a + countValue;
      if (mode === "b") return input.b + countValue;
      if (mode === "c") return input.c + countValue;
      if (mode === "d") return input.d + countValue;
    }

    return extra;
  }

  const localFileCheck = fs.existsSync("package.json");
  const directDbUsers = getUsersFromDatabase();

  return (
    <main>
      <div onClick={() => setCount(count + 1)}>Increase</div>
      <div onClick={() => setDebug(!debug)}>Toggle Debug</div>
      <h1>Dashboard</h1>
      <p>{String(localFileCheck)}</p>
      <p>{String(directDbUsers.length)}</p>
      <p>{String(loading)}</p>
      <p>{String(error)}</p>
      {users
        .filter((user: any) => user.name.includes(filter))
        .map((user: any, index: number) => (
          <div key={index}>
            <span>{user.name}</span>
            <button onClick={() => setSelected(user)}>Select</button>
            <span>{doTooMuch(user, debug, user.role, count, selected)}</span>
          </div>
        ))}
      {selected ? <pre>{JSON.stringify(selected)}</pre> : null}
    </main>
  );
}
