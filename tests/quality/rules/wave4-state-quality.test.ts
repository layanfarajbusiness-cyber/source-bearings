import { describe, expect, test } from "vitest";
import type { Finding } from "@procli/quality/findings/finding.types";
import { runRule } from "@procli/quality/rules/core/run-rules";
import { c001PropDrilling } from "@procli/quality/rules/state/c001-prop-drilling";
import { c002DuplicateState } from "@procli/quality/rules/state/c002-duplicate-state";
import { c003DerivedStateStored } from "@procli/quality/rules/state/c003-derived-state-stored";
import { c004DirectStateMutation } from "@procli/quality/rules/state/c004-direct-state-mutation";
import { c005GlobalStoreForLocalData } from "@procli/quality/rules/state/c005-global-store-for-local-data";
import { c006LocalStateForSharedData } from "@procli/quality/rules/state/c006-local-state-for-shared-data";
import { c007StateUpdateAfterUnmount } from "@procli/quality/rules/state/c007-state-update-after-unmount";
import { c008MultipleSourcesOfTruth } from "@procli/quality/rules/state/c008-multiple-sources-of-truth";
import { c009UnclearStateNaming } from "@procli/quality/rules/state/c009-unclear-state-naming";
import { c010ComplexStateWithoutReducer } from "@procli/quality/rules/state/c010-complex-state-without-reducer";
import { c011TooManyUseStateCalls } from "@procli/quality/rules/state/c011-too-many-usestate-calls";
import { c012ScatteredStateResetLogic } from "@procli/quality/rules/state/c012-scattered-state-reset-logic";

describe("Wave 4 state-management detection quality", () => {
  test("bad state cases are detected with quality-gate metadata", () => {
    const cases = [
      { name: "R-013 prop drilling", findings: run(c001PropDrilling, "src/components/PropDrill.tsx", `
        export function Root(props) {
          return <Middle user={props.user} account={props.account} permissions={props.permissions} theme={props.theme} onUserChange={props.onUserChange} />;
        }
        function Middle(props) {
          return <Leaf user={props.user} account={props.account} permissions={props.permissions} theme={props.theme} onUserChange={props.onUserChange} />;
        }
        function Leaf(props) {
          return <input value={props.user.name} onChange={props.onUserChange} data-theme={props.theme} />;
        }
      `) },
      { name: "R-014 duplicate state", findings: run(c002DuplicateState, "src/components/Duplicate.tsx", `
        export function Duplicate({ user }) {
          const [selectedUser, setSelectedUser] = useState(user);
          const [currentUser, setCurrentUser] = useState(user);
          return <section>{selectedUser.name}{currentUser.name}</section>;
        }
      `) },
      { name: "R-015 derived state", findings: run(c003DerivedStateStored, "src/components/Derived.tsx", `
        export function Derived() {
          const [items, setItems] = useState([]);
          const [filteredItems, setFilteredItems] = useState([]);
          useEffect(() => { setFilteredItems(items.filter(Boolean)); }, [items]);
          return <section>{filteredItems.length}</section>;
        }
      `) },
      { name: "R-016 direct mutation", findings: run(c004DirectStateMutation, "src/components/Mutation.tsx", `
        export function Mutation() {
          const [todos, setTodos] = useState([]);
          function add(todo) { todos.push(todo); setTodos(todos); }
          return <button onClick={() => add("x")}>{todos.length}</button>;
        }
      `) },
      { name: "R-020 multiple sources", findings: run(c008MultipleSourcesOfTruth, "src/components/Sources.tsx", `
        export function Sources({ selectedUser }) {
          const [selectedUserState, setSelectedUserState] = useState(selectedUser);
          const selectedUserFromStore = useUserStore((state) => state.selectedUser);
          useEffect(() => { setSelectedUserState(selectedUserFromStore); }, [selectedUserFromStore]);
          return <section>{selectedUserState.name}</section>;
        }
      `) },
      { name: "R-022 complex state", findings: run(c010ComplexStateWithoutReducer, "src/components/Complex.tsx", `
        export function Complex() {
          const [step, setStep] = useState(1);
          const [status, setStatus] = useState("idle");
          const [error, setError] = useState(null);
          const [name, setName] = useState("");
          const [email, setEmail] = useState("");
          function submit() { if (step === 1) { setStep(2); setStatus("submitting"); setError(null); } }
          return <button onClick={submit}>{status}{name}{email}{error}</button>;
        }
      `) },
      { name: "R-023 too many useState", findings: run(c011TooManyUseStateCalls, "src/components/ManyState.tsx", `
        export function ManyState() {
          const [name, setName] = useState("");
          const [email, setEmail] = useState("");
          const [role, setRole] = useState("");
          const [status, setStatus] = useState("");
          const [loading, setLoading] = useState(false);
          const [error, setError] = useState(null);
          return <section>{name}{email}{role}{status}{String(loading)}{error}</section>;
        }
      `) },
      { name: "R-024 scattered reset", findings: run(c012ScatteredStateResetLogic, "src/components/Reset.tsx", `
        export function Reset() {
          const [name, setName] = useState("");
          const [email, setEmail] = useState("");
          const [step, setStep] = useState(1);
          function cancel() { setName(""); setEmail(""); setStep(1); }
          function close() { setName(""); setEmail(""); setStep(1); }
          return <button onClick={cancel}>{name}{email}{step}</button>;
        }
      `) },
    ];

    for (const item of cases) {
      expect(item.findings.length, item.name).toBeGreaterThan(0);
      expect(item.findings[0]?.detectionScore, item.name).toBeGreaterThanOrEqual(40);
      expect(item.findings[0]?.evidenceStrength, item.name).toBeDefined();
      expect(["visible", "shadow"], item.name).toContain(item.findings[0]?.visibility);
    }
  });

  test("good state patterns are silent or downgraded", () => {
    expect(run(c001PropDrilling, "src/components/SimpleProps.tsx", `
      export function Parent({ user }) { return <Child user={user} />; }
      function Child({ user }) { return <span>{user.name}</span>; }
    `)).toHaveLength(0);

    expect(run(c003DerivedStateStored, "src/components/MemoDerived.tsx", `
      export function MemoDerived({ items }) {
        const filteredItems = useMemo(() => items.filter(Boolean), [items]);
        return <section>{filteredItems.length}</section>;
      }
    `)).toHaveLength(0);

    expect(run(c004DirectStateMutation, "src/components/Immutable.tsx", `
      export function Immutable() {
        const [todos, setTodos] = useState([]);
        function add(todo) { setTodos((current) => [...current, todo]); }
        return <button onClick={() => add("x")}>{todos.length}</button>;
      }
    `)).toHaveLength(0);

    expect(run(c010ComplexStateWithoutReducer, "src/components/Reducer.tsx", `
      export function Reducer() {
        const [state, dispatch] = useReducer(reducer, initialState);
        return <button onClick={() => dispatch({ type: "SUBMIT" })}>{state.status}</button>;
      }
    `)).toHaveLength(0);

    expect(run(c012ScatteredStateResetLogic, "src/components/ResetHelper.tsx", `
      export function ResetHelper() {
        const [name, setName] = useState("");
        const [email, setEmail] = useState("");
        function resetForm() { setName(""); setEmail(""); }
        function cancel() { resetForm(); }
        function close() { resetForm(); }
        return <button onClick={cancel}>{name}{email}</button>;
      }
    `)).toHaveLength(0);
  });

  test("conservative state rules stay info or shadow by default", () => {
    const findings = [
      ...run(c005GlobalStoreForLocalData, "src/stores/ui-store.ts", "export const useUiStore = create(() => ({ isOpen: false, selectedTab: 'users', draft: {}, search: '' }));"),
      ...run(c006LocalStateForSharedData, "src/components/UserPage.tsx", "export function UserPage() { const [user, setUser] = useState(null); return <Profile user={user} />; }"),
      ...run(c007StateUpdateAfterUnmount, "src/components/AsyncPanel.tsx", "export function AsyncPanel() { const [users, setUsers] = useState([]); useEffect(() => { fetch('/api/users').then((r) => r.json()).then(setUsers); }, []); return <section>{users.length}</section>; }"),
      ...run(c009UnclearStateNaming, "src/components/Names.tsx", "export function Names() { const [data, setData] = useState(null); const [flag, setFlag] = useState(false); return <section>{String(data)}{String(flag)}</section>; }"),
    ];

    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((finding) => finding.severity === "info")).toBe(true);
    expect(findings.every((finding) => finding.visibility === "visible" || finding.visibility === "shadow")).toBe(true);
    expect(findings.every((finding) => finding.detectionScore === undefined || finding.detectionScore <= 50)).toBe(true);
  });

  test("test, story, and generated files do not produce visible Wave 4 findings", () => {
    for (const filePath of [
      "src/components/ManyState.test.tsx",
      "src/components/ManyState.stories.tsx",
      "src/generated/ManyState.tsx",
    ]) {
      const findings = run(c011TooManyUseStateCalls, filePath, `
        export function ManyState() {
          const [a] = useState("");
          const [b] = useState("");
          const [c] = useState("");
          const [d] = useState("");
          const [e] = useState("");
          const [f] = useState("");
          return <section>{a}{b}{c}{d}{e}{f}</section>;
        }
      `);
      expect(findings.filter((finding) => finding.visibility !== "shadow")).toHaveLength(0);
    }
  });

  test("shadow state findings remain isolated from visible scoring assumptions", () => {
    const findings = run(c009UnclearStateNaming, "src/components/Names.tsx", `
      export function Names() {
        const [data, setData] = useState(null);
        return <section>{String(data)}</section>;
      }
    `);

    expect(findings.every((finding) => finding.severity === "info")).toBe(true);
    expect(findings.every((finding) => finding.visibility === "visible" || finding.visibility === "shadow")).toBe(true);
  });
});

function run(rule: any, filePath: string, source: string): Finding[] {
  return runRule({
    rule,
    context: {
      rootPath: ".",
      parsedFiles: [parsedFile(filePath, source)],
      options: {},
    },
  }).findings;
}

function parsedFile(filePath: string, source: string): any {
  return {
    ok: true,
    filePath,
    path: filePath,
    source,
    content: source,
    language: filePath.endsWith(".tsx") ? "tsx" : "typescript",
    roles: filePath.endsWith(".tsx") ? ["ui_component"] : ["state"],
    lineCount: source.split(/\r?\n/).length,
  };
}
