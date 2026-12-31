import { t } from "../i18n.ts";
import { useId, useState } from "react";
import type { ModuleInfo } from "../bindings";
import type { State } from "./usePlugins";
import { Input } from "../ui/controls";
import { aliasIssue, parseSubcommands } from "./aliases";

function AliasRow({ label, description, value, disabled, validate, save, kind = "alias" }: {
  label: string;
  description?: string;
  value: string;
  disabled: boolean;
  validate: (value: string) => string;
  save: (value: string) => Promise<boolean>;
  kind?: "alias" | "main" | "subcommands";
}) {
  const id = useId();
  const [draft, setDraft] = useState<string>();
  const [saving, setSaving] = useState(false);
  const issue = validate(draft ?? value);

  async function commit() {
    if (draft === undefined || issue || saving) return;
    if (draft.trim() === value) return setDraft(undefined);
    setSaving(true);
    try {
      if (await save(draft.trim())) setDraft(undefined);
    } finally {
      setSaving(false);
    }
  }

  return <div className="plugin-row alias-row">
    <label htmlFor={id}>{label}{description && <small>{description}</small>}</label>
    <Input id={id} value={draft ?? value} aria-label={kind === "main" ? t("Main alias") : label + " " + kind}
      disabled={saving || disabled} placeholder={kind === "subcommands" ? t("Add subcommands") : t("Add alias")}
      spellCheck={false} autoCapitalize="off" autoComplete="off"
      aria-invalid={!!issue} aria-describedby={issue ? id + "-error" : undefined}
      onChange={event => setDraft(event.target.value)}
      onBlur={() => void commit()}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") {
          event.preventDefault();
          if (!issue) event.currentTarget.blur();
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          setDraft(undefined);
        }
      }} />
    {issue && <small className="alias-error" role="alert" id={id + "-error"}>{issue}</small>}
  </div>;
}

export function CommandAliases({ module, state }: { module: ModuleInfo; state: State }) {
  const group = module.alias_group;
  const direct = module.commands.filter(cmd => !cmd.grouped);
  const aliases = direct.length > 0 && <section className="plugin-section">
    <h2 className="preferences-section-label">{t("Command aliases")}</h2>
    <div className="preference-card">{direct.map(cmd =>
      <AliasRow key={cmd.id} label={cmd.name} disabled={state.busy} value={cmd.options.alias}
        validate={value => aliasIssue(state.settings, value, cmd.id)}
        save={value => state.setCommandAlias(cmd.id, value)} />
    )}</div>
    <p className="plugin-section-hint">{t("Type an alias in Beam to open its command.")}</p>
  </section>;

  if (!group) return aliases;
  const prefix = group.alias;
  return <>
    <section className="plugin-section">
      <h2 className="preferences-section-label">{t("Main alias")}</h2>
      <div className="preference-card">
        <AliasRow kind="main" label={module.name} disabled={state.busy} value={prefix}
          validate={value => aliasIssue(state.settings, value, module.id)}
          save={alias => state.update({ kind: "group_alias", id: module.id, alias })} />
      </div>
      <p className="plugin-section-hint">{prefix
        ? <>{t("Type")} <strong>{prefix}</strong> {t("to see available subcommands.")}</>
        : t("Set a main alias to enable subcommands.")}</p>
    </section>
    <section className="plugin-section">
      <h2 className="preferences-section-label">{t("Subcommands")}</h2>
      <div className="preference-card">
        {module.commands.map(cmd => {
          const id = cmd.id.split("/")[1];
          if (!Object.hasOwn(group.subcommands, id)) return null;
          const tokens = group.subcommands[id];
          const parse = (value: string) => parseSubcommands(value, group, id);
          return <AliasRow key={id} kind="subcommands" label={cmd.name} value={tokens.join(", ")}
            description={prefix ? tokens.map(token => prefix + " " + token).join(" · ") : undefined}
            disabled={state.busy} validate={value => parse(value).issue}
            save={value => state.update({ kind: "subcommands", id: module.id, command: id, aliases: parse(value).aliases })} />;
        })}
      </div>
      <p className="plugin-section-hint">{t("Use spaces for nested commands and commas for alternative names.")}</p>
    </section>
    {aliases}
  </>;
}
