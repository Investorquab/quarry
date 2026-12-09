import { useEffect, useState } from "react";
import type { Account } from "../lib/account";
import { namesOf, setName } from "../lib/pack";
import { friendly } from "../lib/errors";

/**
 * The name other players see instead of an address. Signed by the player's key (the guest key signs
 * without asking; a wallet asks once), so nobody can name someone else.
 */
export function NameField({ account, onSaved }: { account: Account; onSaved?: (name: string) => void }) {
  const [name, setValue] = useState("");
  const [saved, setSaved] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    void namesOf([account.address]).then((n) => {
      const v = n[account.address.toLowerCase()];
      if (v) {
        setSaved(v);
        setValue(v);
      }
    });
  }, [account.address]);
  const save = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const v = await setName(account, name);
      setSaved(v);
      onSaved?.(v);
    } catch (e) {
      setError(friendly(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="name-field"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <label htmlFor="player-name">Your name</label>
      <input
        id="player-name"
        value={name}
        maxLength={20}
        onChange={(e) => setValue(e.target.value)}
        placeholder="What should the others call you?"
        autoComplete="nickname"
      />
      <button className="secondary" disabled={busy || name.trim().length < 2 || name.trim() === saved}>
        {busy ? "Saving…" : saved && name.trim() === saved ? "Saved" : "Save"}
      </button>
      {error && <span className="bad">{error}</span>}
    </form>
  );
}
