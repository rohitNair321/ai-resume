/**
 * Shared CSS for all resume builder section editors.
 *
 * WHY THIS EXISTS:
 * Angular's ViewEncapsulation.Emulated adds a unique _ngcontent-xxx attribute to
 * every element in a component's OWN template, and scopes all `styles` / `styleUrls`
 * rules to that attribute.  CSS defined in the PARENT component's .scss (e.g.
 * resume-builder.component.scss) is scoped to the PARENT's template, so it never
 * reaches any child component's template — even though the selector names match.
 *
 * Solution: include these shared styles in each editor component's own `styles` array.
 * Angular will then scope them correctly to that component's template.
 */
export const EDITOR_STYLES: string[] = [`
/* ============================================================
   Editor Panel wrapper
   ============================================================ */
.editor-panel {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  padding: 1rem 0;
}

.editor-panel__title {
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--text-primary);
  margin: 0 0 0.5rem;
  padding-bottom: 0.5rem;
  border-bottom: 1px solid var(--border);
}

.editor-panel__textarea {
  width: 100%;
  min-height: 120px;
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--text-primary);
  font-size: 0.85rem;
  resize: vertical;
  font-family: inherit;
  box-sizing: border-box;
}
.editor-panel__textarea:focus {
  outline: none;
  border-color: var(--brand-6);
}

/* ============================================================
   Field layout
   ============================================================ */
.field-grid {
  display: grid;
  gap: 0.75rem;
}
.field-grid--2 {
  grid-template-columns: 1fr 1fr;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

label {
  font-size: 0.75rem;
  font-weight: 500;
  color: var(--text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

/* All text inputs + selects (not checkboxes) */
input:not([type="checkbox"]),
select {
  height: 36px;
  padding: 0 0.75rem;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--text-primary);
  font-size: 0.85rem;
  font-family: inherit;
  width: 100%;
  box-sizing: border-box;
}
input:not([type="checkbox"]):focus,
select:focus {
  outline: none;
  border-color: var(--brand-6);
}
input:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* Generic textareas inside a panel */
.editor-panel textarea {
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--text-primary);
  font-size: 0.85rem;
  font-family: inherit;
  resize: vertical;
  width: 100%;
  box-sizing: border-box;
}
.editor-panel textarea:focus {
  outline: none;
  border-color: var(--brand-6);
}

/* ============================================================
   Buttons
   ============================================================ */
.btn-add {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.4rem 0.75rem;
  border: 1.5px dashed var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 0.8rem;
  cursor: pointer;
  transition: border-color 0.15s, color 0.15s;
}
.btn-add:hover {
  border-color: var(--brand-6);
  color: var(--brand-6);
}
.btn-add .material-icons {
  font-size: 1rem;
}

.btn-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  flex-shrink: 0;
  transition: background 0.15s, color 0.15s;
  padding: 0;
}
.btn-icon:hover {
  background: var(--surface-alt, rgba(0,0,0,0.06));
  color: var(--text-primary);
}
.btn-icon .material-icons {
  font-size: 1.1rem;
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  cursor: pointer;
  font-size: 0.8rem;
  font-weight: 500;
  padding: 0.35rem 0.75rem;
  transition: background 0.15s;
  border: none;
  font-family: inherit;
}
.btn-ghost {
  background: transparent;
  color: var(--text-secondary);
  border: 1px solid var(--border);
}
.btn-ghost:hover { background: var(--surface-alt); }
.btn-ai {
  background: var(--brand-6);
  color: #fff;
}
.btn-ai:hover { filter: brightness(1.08); }
.btn-sm {
  font-size: 0.78rem;
  padding: 0.3rem 0.65rem;
}

/* ============================================================
   Experience / Projects entry
   ============================================================ */
.exp-entry {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 0.75rem;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  background: var(--surface);
}
.exp-entry__header {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.exp-entry__header-label {
  flex: 1;
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* ============================================================
   Bullet rows
   ============================================================ */
.exp-bullets {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}
.exp-bullets__label {
  font-size: 0.75rem;
  font-weight: 500;
  color: var(--text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.bullet-row {
  display: flex;
  align-items: flex-start;
  gap: 0.25rem;
}
.bullet-input {
  flex: 1;
  min-height: 56px;
  padding: 0.4rem 0.6rem;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--text-primary);
  font-size: 0.82rem;
  resize: vertical;
  font-family: inherit;
  box-sizing: border-box;
}
.bullet-input:focus {
  outline: none;
  border-color: var(--brand-6);
}

.checkbox-label {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  font-size: 0.78rem;
  color: var(--text-secondary);
  margin-top: 0.25rem;
  cursor: pointer;
  text-transform: none;
  letter-spacing: 0;
  font-weight: 400;
}
.checkbox-label input[type="checkbox"] {
  width: auto;
  height: auto;
}

/* ============================================================
   Education entry
   ============================================================ */
.edu-entry {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 0.75rem;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  background: var(--surface);
}

/* ============================================================
   Simple entry (Certifications)
   ============================================================ */
.simple-entry {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 0.75rem;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  background: var(--surface);
}
.simple-entry__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.simple-entry__num {
  font-size: 0.75rem;
  font-weight: 700;
  color: var(--text-secondary);
  background: var(--surface-alt, rgba(0,0,0,0.05));
  width: 24px;
  height: 24px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

/* ============================================================
   Skills editor
   ============================================================ */
.skill-group {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 0.75rem;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  background: var(--surface);
}
.skill-group__name {
  height: 32px;
  padding: 0 0.6rem;
  border: none;
  border-bottom: 1.5px solid var(--border);
  border-radius: 0;
  background: transparent;
  color: var(--text-primary);
  font-size: 0.82rem;
  font-weight: 600;
  font-family: inherit;
  width: 100%;
  box-sizing: border-box;
}
.skill-group__name:focus {
  outline: none;
  border-bottom-color: var(--brand-6);
}
.skill-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
  align-items: center;
}
.skill-tag {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
  padding: 0.2rem 0.5rem;
  background: color-mix(in srgb, var(--brand-6) 12%, transparent);
  color: var(--brand-6);
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 500;
}
.skill-tag button {
  background: none;
  border: none;
  color: inherit;
  cursor: pointer;
  font-size: 0.8rem;
  padding: 0;
  line-height: 1;
  opacity: 0.7;
}
.skill-tag button:hover { opacity: 1; }
.skill-tag-input {
  height: 28px;
  padding: 0 0.5rem;
  border: 1px dashed var(--border);
  border-radius: 999px;
  background: transparent;
  color: var(--text-primary);
  font-size: 0.75rem;
  font-family: inherit;
  width: 100px;
  box-sizing: border-box;
}
.skill-tag-input:focus {
  outline: none;
  border-color: var(--brand-6);
}

/* ============================================================
   Languages editor
   ============================================================ */
.lang-entry {
  display: flex;
  align-items: flex-end;
  gap: 0.75rem;
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
}
.lang-entry .field {
  flex: 1;
}

/* ============================================================
   Custom sections editor
   ============================================================ */
.custom-entry {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 0.75rem;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  background: var(--surface);
}
.custom-entry__header {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.custom-entry__title {
  flex: 1;
  height: 32px;
  padding: 0 0.6rem;
  border: none;
  border-bottom: 1.5px solid var(--border);
  border-radius: 0;
  background: transparent;
  color: var(--text-primary);
  font-size: 0.85rem;
  font-weight: 600;
  font-family: inherit;
  box-sizing: border-box;
}
.custom-entry__title:focus {
  outline: none;
  border-bottom-color: var(--brand-6);
}

/* ============================================================
   Summary editor — AI enhance row
   ============================================================ */
.editor-panel__ai-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  flex-wrap: wrap;
}
.tone-chips {
  display: flex;
  gap: 0.35rem;
}
.tone-chip {
  padding: 0.25rem 0.65rem;
  border: 1.5px solid var(--border);
  border-radius: 999px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 0.75rem;
  cursor: pointer;
  transition: border-color 0.15s, color 0.15s, background 0.15s;
  font-family: inherit;
}
.tone-chip:hover {
  border-color: var(--brand-6);
  color: var(--brand-6);
}
.tone-chip--active {
  border-color: var(--brand-6);
  background: color-mix(in srgb, var(--brand-6) 10%, transparent);
  color: var(--brand-6);
  font-weight: 600;
}
`];
