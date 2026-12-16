import { GEKI_SECTION_LABELS, GEKI_STAGING_FIELDS, GEKI_STAGING_LABELS, type GekiOutputField } from "@minori/contracts";

import { CopyLabel } from "../copy-label";

import type { GekiEdit, GekiScript } from "./script";

type Edit = (change: GekiEdit) => void;
type Copy = (section: GekiOutputField) => void;

function GekiSectionHeading({ section, labelFor, headingId, copyDisabled, copiedField, onCopy }: {
  readonly section: GekiOutputField;
  readonly copiedField: string | null;
  readonly labelFor?: string;
  readonly headingId?: string;
  readonly copyDisabled: boolean;
  readonly onCopy: Copy;
}) {
  const label = GEKI_SECTION_LABELS[section];
  return (
    <div className="geki-compose-section__heading">
      {labelFor === undefined ? <h3 id={headingId}>{label}</h3> : <label htmlFor={labelFor}>{label}</label>}
      <button className="compose-copy" type="button" disabled={copyDisabled} onClick={() => onCopy(section)}><CopyLabel copied={copiedField === section}>{label}をコピー</CopyLabel></button>
    </div>
  );
}

function GekiCastRows({ script, copyDisabled, copiedField, onEdit, onCopy }: { readonly script: GekiScript; readonly copyDisabled: boolean; readonly copiedField: string | null; readonly onEdit: Edit; readonly onCopy: Copy }) {
  return (
    <section className="geki-compose-section" aria-labelledby="geki-cast-title">
      <GekiSectionHeading section="cast" headingId="geki-cast-title" copyDisabled={copyDisabled} copiedField={copiedField} onCopy={onCopy} />
      <ol className="geki-compose-rows">
        {script.cast.map((row, index) => (
          <li className="geki-compose-row" key={row.id}>
            <div className="geki-compose-row__pair">
              <label className="geki-compose-mini">
                <span>役名</span>
                <input type="text" value={row.role} onChange={(event) => onEdit({ type: "cast", index, field: "role", value: event.currentTarget.value })} />
              </label>
              <label className="geki-compose-mini geki-compose-mini--count">
                <span>人数</span>
                <input type="text" inputMode="numeric" value={row.count} onChange={(event) => onEdit({ type: "cast", index, field: "count", value: event.currentTarget.value })} />
              </label>
            </div>
            <label className="geki-compose-mini">
              <span>役の説明</span>
              <textarea value={row.description} onChange={(event) => onEdit({ type: "cast", index, field: "description", value: event.currentTarget.value })} spellCheck="false" />
            </label>
            <button className="geki-compose-remove" type="button" disabled={script.cast.length <= 1} onClick={() => onEdit({ type: "remove_cast", index })}>この役を外す</button>
          </li>
        ))}
      </ol>
      <button className="compose-copy" type="button" onClick={() => onEdit({ type: "add_cast" })}>役を足す</button>
    </section>
  );
}

function GekiSceneRows({ script, copyDisabled, copiedField, onEdit, onCopy }: { readonly script: GekiScript; readonly copyDisabled: boolean; readonly copiedField: string | null; readonly onEdit: Edit; readonly onCopy: Copy }) {
  const roleOptions = [...new Set(script.cast.map((row) => row.role.trim()).filter((name) => name.length > 0))];
  return (
    <section className="geki-compose-section" aria-labelledby="geki-scenes-title">
      <GekiSectionHeading section="scenes" headingId="geki-scenes-title" copyDisabled={copyDisabled} copiedField={copiedField} onCopy={onCopy} />
      <datalist id="geki-role-options">
        {roleOptions.map((name) => <option key={name} value={name} />)}
      </datalist>
      <ol className="geki-compose-rows">
        {script.scenes.map((scene, sceneIndex) => (
          <li className="geki-compose-row" key={scene.id}>
            <h4>場面{sceneIndex + 1}</h4>
            <label className="geki-compose-mini">
              <span>ナレーション</span>
              <textarea value={scene.narration} onChange={(event) => onEdit({ type: "narration", scene: sceneIndex, value: event.currentTarget.value })} spellCheck="false" />
            </label>
            <ol className="geki-compose-lines">
              {scene.lines.map((line, lineIndex) => (
                <li className="geki-compose-line" key={line.id}>
                  <label className="geki-compose-mini geki-compose-mini--role">
                    <span>役名</span>
                    <input type="text" list="geki-role-options" value={line.role} onChange={(event) => onEdit({ type: "line", scene: sceneIndex, line: lineIndex, field: "role", value: event.currentTarget.value })} />
                  </label>
                  <label className="geki-compose-mini">
                    <span>セリフ</span>
                    <textarea value={line.text} onChange={(event) => onEdit({ type: "line", scene: sceneIndex, line: lineIndex, field: "text", value: event.currentTarget.value })} spellCheck="false" />
                  </label>
                  <button className="geki-compose-remove" type="button" disabled={scene.lines.length <= 1} onClick={() => onEdit({ type: "remove_line", scene: sceneIndex, line: lineIndex })}>このセリフを消す</button>
                </li>
              ))}
            </ol>
            <div className="compose-check-actions">
              <button className="compose-copy" type="button" onClick={() => onEdit({ type: "add_line", scene: sceneIndex })}>セリフを足す</button>
              <button className="geki-compose-remove" type="button" disabled={script.scenes.length <= 1} onClick={() => onEdit({ type: "remove_scene", scene: sceneIndex })}>この場面を消す</button>
            </div>
          </li>
        ))}
      </ol>
      <button className="compose-copy" type="button" onClick={() => onEdit({ type: "add_scene" })}>場面を足す</button>
    </section>
  );
}

export function GekiScriptEditor({ script, disabled, copyDisabled, copiedField, notices, onEdit, onCopy }: {
  readonly script: GekiScript;
  readonly disabled: boolean;
  readonly copyDisabled: boolean;
  readonly copiedField: string | null;
  readonly notices: readonly string[];
  readonly onEdit: Edit;
  readonly onCopy: Copy;
}) {
  return (
    <fieldset className="geki-compose-editor" disabled={disabled} aria-labelledby="geki-edit-title">
      <legend id="geki-edit-title">台本を編集</legend>

      <div className="geki-compose-section">
        <GekiSectionHeading section="title" labelFor="geki-title" copyDisabled={copyDisabled} copiedField={copiedField} onCopy={onCopy} />
        <input id="geki-title" type="text" value={script.title} onChange={(event) => onEdit({ type: "title", value: event.currentTarget.value })} />
      </div>

      <div className="geki-compose-section">
        <GekiSectionHeading section="synopsis" labelFor="geki-synopsis" copyDisabled={copyDisabled} copiedField={copiedField} onCopy={onCopy} />
        <textarea id="geki-synopsis" value={script.synopsis} onChange={(event) => onEdit({ type: "synopsis", value: event.currentTarget.value })} spellCheck="false" />
      </div>

      <GekiCastRows script={script} copyDisabled={copyDisabled} copiedField={copiedField} onEdit={onEdit} onCopy={onCopy} />
      <GekiSceneRows script={script} copyDisabled={copyDisabled} copiedField={copiedField} onEdit={onEdit} onCopy={onCopy} />

      <section className="geki-compose-section" aria-labelledby="geki-staging-title">
        <GekiSectionHeading section="staging_notes" headingId="geki-staging-title" copyDisabled={copyDisabled} copiedField={copiedField} onCopy={onCopy} />
        {GEKI_STAGING_FIELDS.map((field) => (
          <label className="geki-compose-mini" key={field}>
            <span>{GEKI_STAGING_LABELS[field]}</span>
            <textarea value={script.staging_notes[field]} onChange={(event) => onEdit({ type: "staging", field, value: event.currentTarget.value })} spellCheck="false" />
          </label>
        ))}
      </section>

      {notices.length > 0 ? (
        <div className="geki-compose-notices" role="status">
          <p>配役と台本を確認してください。</p>
          <ul>{notices.map((notice) => <li key={notice}>{notice}</li>)}</ul>
        </div>
      ) : null}
    </fieldset>
  );
}
