"use client";

import { useEffect, useState } from "react";

type User = {
  id: string;
  name: string;
};

export function MessyStatePanel({ user }: { user: User }) {
  const [userCopy, setUserCopy] = useState(user);
  const [name, setName] = useState(user.name);
  const [status, setStatus] = useState("idle");
  const [isLoading, setIsLoading] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [data, setData] = useState<User | null>(null);
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState("name");
  const [page, setPage] = useState(1);
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedId, setSelectedId] = useState("");

  useEffect(() => {
    setIsLoading(true);

    fetch("/api/user")
      .then((response) => response.json())
      .then((nextUser) => {
        setData(nextUser);
        setUserCopy(nextUser);
        setSelectedUser(nextUser);
        setName(nextUser.name);
        setStatus("done");
        setIsLoading(false);
      })
      .catch(() => {
        setHasError(true);
        setStatus("failed");
        setIsLoading(false);
      });
  }, []);

  function resetEverything() {
    setUserCopy(user);
    setName(user.name);
    setStatus("idle");
    setIsLoading(false);
    setHasError(false);
    setData(null);
    setSelectedUser(null);
    setFilter("");
    setSort("name");
    setPage(1);
    setModalOpen(false);
    setSelectedId("");
  }

  if (hasError) return <p>Failed</p>;
  if (isLoading) return <p>Loading</p>;

  return (
    <section>
      <button onClick={resetEverything}>Reset</button>
      <p>{userCopy.name}</p>
      <p>{name}</p>
      <p>{status}</p>
      <p>{data?.name}</p>
      <p>{selectedUser?.name}</p>
      <p>{filter}</p>
      <p>{sort}</p>
      <p>{page}</p>
      <p>{String(modalOpen)}</p>
      <p>{selectedId}</p>
    </section>
  );
}
