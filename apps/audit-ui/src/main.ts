// The SkillUnit Audit App: it renders the result of `audit_review` and calls no tool. The
// maintainer accepts or skips each finding, picks one outcome, and Proceed sends at most one
// message to the host agent.
import { App } from '@modelcontextprotocol/ext-apps';
import {
  CHOICES,
  DECLARED_TARGETS_HEADING,
  FINDING_SEVERITIES,
  PROTECTION_UNKNOWN_HEADING,
  PROTECT_BUTTONS,
  TOOL_NAMES,
  UNTIED_NOTE,
  buildHandoffMessage,
  buildProtectAllMessage,
  canAccept,
  eligibleUntiedFiles,
  fileChanges,
  formatRange,
  type AuditReview,
  type Choice,
  type CitedLines,
  type EligibleUntiedFile,
  type FileChange,
  type FilePassages,
  type FindingSeverity,
  type ProtectAllOptions,
  type ReviewFinding,
} from '../../../packages/mcp/src/review.js';
import { MCP_SERVER_VERSION } from '../../../packages/mcp/src/types.js';

declare const __SKILLUNIT_UI_VERSION__: string | undefined;
const UI_VERSION = typeof __SKILLUNIT_UI_VERSION__ === 'string' && __SKILLUNIT_UI_VERSION__ ? __SKILLUNIT_UI_VERSION__ : MCP_SERVER_VERSION;

type Screen = 'review' | 'next' | 'done' | 'summary';
type Decision = 'accepted' | 'skipped';
type SeverityFilter = 'all' | FindingSeverity;

const SEVERITY_LABEL: Record<FindingSeverity, string> = {
  blocking: 'Blocking',
  degraded: 'Degraded',
  harmless: 'Harmless',
};
type Outcome =
  | { mode: 'left' }
  | { mode: 'sent'; choice: Choice; message: string; files: FileChange[] }
  | { mode: 'copy'; choice: Choice; message: string; files: FileChange[]; note: string };
/** What became of the message of Protect the rest or Protect all. */
type ProtectOutcome = { mode: 'sent'; files: string[] } | { mode: 'copy'; files: string[]; message: string; note: string };

interface State {
  review: AuditReview | null;
  /** The text of a result that carried no review. */
  failure: string | null;
  screen: Screen;
  decisions: Map<string, Decision>;
  severityFilter: SeverityFilter;
  open: string | null;
  choice: Choice;
  /** The maintainer picked an outcome, so going back and forth keeps it. */
  choiceMade: boolean;
  sending: boolean;
  outcome: Outcome | null;
  /** The skill files whose untied passages to protect: all of them at first. */
  protectFiles: Set<string>;
  protectSending: boolean;
  protectOutcome: ProtectOutcome | null;
  canSendMessage: boolean;
  banner: string | null;
  announcement: string;
}

const state: State = {
  review: null,
  failure: null,
  screen: 'review',
  decisions: new Map(),
  severityFilter: 'all',
  open: null,
  choice: 'fix_and_protect',
  choiceMade: false,
  sending: false,
  outcome: null,
  protectFiles: new Set(),
  protectSending: false,
  protectOutcome: null,
  canSendMessage: false,
  banner: null,
  announcement: '',
};

let host: App | null = null;
const MINUS = '−';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | boolean | null | undefined> | null,
  ...children: Array<Node | string | null | undefined | false>
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    node.setAttribute(k, v === true ? '' : v);
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

function svg(viewBox: string, size: number, paths: Array<Record<string, string>>, cls?: string): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const node = document.createElementNS(ns, 'svg');
  node.setAttribute('width', String(size));
  node.setAttribute('height', String(size));
  node.setAttribute('viewBox', viewBox);
  node.setAttribute('fill', 'none');
  node.setAttribute('aria-hidden', 'true');
  if (cls) node.setAttribute('class', cls);
  for (const attrs of paths) {
    const p = document.createElementNS(ns, 'path');
    for (const [k, v] of Object.entries(attrs)) p.setAttribute(k, v);
    node.appendChild(p);
  }
  return node;
}

/** The SkillUnit mark: a document with a green check, as on skillunit.dev. */
const mark = () =>
  svg('0 0 24 24', 22, [
    { d: 'M6 2.75h8.25L19.25 7.75V20.25a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V3.75a1 1 0 0 1 1-1z', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linejoin': 'round' },
    { d: 'M14 2.75V8h5.25', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linejoin': 'round' },
    { d: 'M8.5 14.25l2.5 2.5 4.75-5', stroke: 'var(--su-accent)', 'stroke-width': '2.2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
  ]);

const chevron = (cls: string, direction: 'down' | 'right') =>
  svg('0 0 16 16', 16, [{ d: direction === 'down' ? 'M3 6l5 5 5-5' : 'M6 3l5 5-5 5', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }], cls);

/** Text with `code` spans. */
function inline(text: string): DocumentFragment {
  const frag = document.createDocumentFragment();
  for (const part of text.split(/(`[^`]+`)/g)) {
    if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) frag.appendChild(el('code', null, part.slice(1, -1)));
    else if (part) frag.appendChild(document.createTextNode(part));
  }
  return frag;
}

function cited(label: string, c: CitedLines): HTMLElement {
  const pre = el('pre', { class: 'diff-pre' });
  c.lines.forEach((line, i) => pre.appendChild(el('span', { class: 'diff-line ctx' }, `${c.start + i}  ${line || ' '}`)));
  return el('div', { class: 'code-card' }, el('div', { class: 'code-header' }, el('strong', null, label), el('span', null, formatRange(c))), pre);
}

function diffBox(diff: string, compact: boolean): HTMLElement {
  const pre = el('pre', { class: 'diff-pre' });
  for (const line of diff.split('\n')) {
    const header = line.startsWith('--- ') || line.startsWith('+++ ') || line.startsWith('@@');
    if (compact && header) continue;
    const cls = header ? 'hunk' : line.startsWith('-') ? 'del' : line.startsWith('+') ? 'add' : 'ctx';
    const text = cls === 'del' ? `${MINUS} ${line.slice(1)}` : cls === 'add' ? `+ ${line.slice(1)}` : line || ' ';
    pre.appendChild(el('span', { class: `diff-line ${cls}` }, text));
  }
  return el('div', { class: 'diff-box' }, pre);
}

function breakablePath(path: string): DocumentFragment {
  const frag = document.createDocumentFragment();
  path.split('/').forEach((seg, i) => {
    if (i > 0) frag.append('/', el('wbr'));
    frag.append(seg);
  });
  return frag;
}

function focus(target: Element | null): void {
  if (target instanceof HTMLElement) target.focus({ preventScroll: false });
}

function announce(text: string): void {
  state.announcement = '';
  render();
  requestAnimationFrame(() => {
    state.announcement = text;
    const live = document.getElementById('live-announcer');
    if (live) live.textContent = text;
  });
}

function go(screen: Screen): void {
  state.screen = screen;
  render();
  focus(document.querySelector('h1'));
  window.scrollTo(0, 0);
}

const acceptable = (r: AuditReview) => r.findings.filter(canAccept);
const runtimeOnly = (r: AuditReview) => r.findings.filter((f) => !canAccept(f));

function counts(r: AuditReview) {
  const items = acceptable(r);
  const acceptedIds = items.filter((f) => state.decisions.get(f.input.id) === 'accepted').map((f) => f.input.id);
  const skippedIds = items.filter((f) => state.decisions.get(f.input.id) === 'skipped').map((f) => f.input.id);
  return { total: items.length, acceptedIds, skippedIds, decided: acceptedIds.length + skippedIds.length, allDecided: acceptedIds.length + skippedIds.length === items.length };
}

const acceptedFindings = (r: AuditReview) => r.findings.filter((f) => state.decisions.get(f.input.id) === 'accepted');

/** The audited files with eligible passages whose protection is unknown; none from a server that counts no passages. */
const eligibleFiles = (r: AuditReview, opts: ProtectAllOptions = {}): EligibleUntiedFile[] => eligibleUntiedFiles(r, opts);
/** The checked files, in the order of the review, filtered by the same eligibility logic. */
const chosenFiles = (r: AuditReview, opts: ProtectAllOptions = {}): string[] =>
  eligibleFiles(r, opts).map((e) => e.file.path).filter((p) => state.protectFiles.has(p));
/** Audited files where static scan found declared `#heading` targets (not verified by running tests). */
const declaredFiles = (r: AuditReview): FilePassages[] => (r.passages ?? []).filter((f) => f.declaredTargets?.length);

function fileCountText(entry: EligibleUntiedFile): string {
  const { file: f, ranges } = entry;
  const parts: string[] = [];
  if (f.tied > 0) parts.push(`${f.tied} tied`);
  if (f.targeted) parts.push(`${f.targeted} declared (not run)`);
  parts.push(`${ranges.length} of ${f.total} protection unknown`);
  return parts.join(' · ');
}

function fileAriaLabel(entry: EligibleUntiedFile): string {
  const { file: f, ranges } = entry;
  const bits: string[] = [`${ranges.length} of ${f.total} passages with protection unknown`];
  if (f.tied > 0) bits.push(`${f.tied} tied`);
  if (f.targeted) bits.push(`${f.targeted} declared target${f.targeted === 1 ? '' : 's'} not run`);
  return `${f.path}: ${bits.join(', ')}`;
}

/** Informational panel for statically detected `#heading` targets (read-only server never runs tests). */
function declaredTargetsSection(r: AuditReview): HTMLElement | null {
  const files = declaredFiles(r);
  if (!files.length) return null;
  const items = files.map((f) => {
    const refs = f
      .declaredTargets!.map((t) => `${t.unitId ? `${t.unitId} in ` : ''}${t.testFile}:${t.line} (${t.target})`)
      .join(', ');
    return el(
      'li',
      { 'data-file-path': f.path },
      el('code', null, f.path),
      ` (${f.targeted ?? 0} of ${f.total} matched statically): ${refs}`,
    );
  });
  return el(
    'section',
    { class: 'protect-section', id: 'declared-targets', 'aria-labelledby': 'declared-targets-heading' },
    el('div', { class: 'section-kicker' }, el('h2', { id: 'declared-targets-heading', class: 'section-heading' }, DECLARED_TARGETS_HEADING)),
    el(
      'div',
      { class: 'box' },
      el(
        'p',
        { class: 'screen-sub', style: 'margin:0' },
        'This read-only server does not run tests. Static scan found declared SkillUnit heading targets (inspect existing tests before adding any):',
      ),
      el('ul', { class: 'handoff-list' }, ...items),
    ),
  );
}

/** The eligible files with passages whose protection is unknown, each with a checkbox, checked at first. */
function untiedList(entries: EligibleUntiedFile[], disabled: boolean): HTMLElement {
  const list = el('ul', { class: 'untied-list', id: 'untied-files' });
  for (const entry of entries) {
    const f = entry.file;
    const id = `protect-${f.path.replace(/[^a-zA-Z0-9]+/g, '-')}`;
    const box = el('input', {
      id,
      type: 'checkbox',
      checked: state.protectFiles.has(f.path),
      disabled,
      'data-file-path': f.path,
      'aria-label': fileAriaLabel(entry),
    });
    box.addEventListener('change', () => {
      if (box.checked) state.protectFiles.add(f.path);
      else state.protectFiles.delete(f.path);
      render();
      document.getElementById(id)?.focus({ preventScroll: true });
    });
    list.appendChild(
      el(
        'li',
        { class: 'untied-row', 'data-file-path': f.path },
        box,
        el(
          'label',
          { for: id, class: 'untied-label' },
          el('span', { class: 'file-row-path' }, breakablePath(f.path)),
          el('span', { class: 'untied-count' }, fileCountText(entry)),
        ),
      ),
    );
  }
  return list;
}

/**
 * "Protection unknown": the list and a button that sends the message of Protect the rest (or,
 * with no finding, Protect all), or shows it to copy. Nothing when no eligible passage remains.
 */
function protectSection(
  r: AuditReview,
  label: (typeof PROTECT_BUTTONS)[keyof typeof PROTECT_BUTTONS],
  opts: ProtectAllOptions,
): HTMLElement | null {
  const entries = eligibleFiles(r, opts);
  if (!entries.length && !state.protectOutcome) return null;
  const wrap = el('section', { class: 'protect-section', id: 'protect-section', 'aria-labelledby': 'protect-heading' });
  wrap.appendChild(el('div', { class: 'section-kicker' }, el('h2', { id: 'protect-heading', class: 'section-heading' }, PROTECTION_UNKNOWN_HEADING)));
  const done = state.protectOutcome;
  if (done?.mode === 'sent') {
    wrap.appendChild(
      el(
        'div',
        { class: 'box accent', id: 'protect-result' },
        el('p', { class: 'box-heading accent' }, `${label} · one message sent`),
        el('ul', { class: 'handoff-list' }, ...done.files.map((p) => el('li', null, el('code', null, p)))),
      ),
    );
    return wrap;
  }
  if (done?.mode === 'copy') {
    const copyBtn = el('button', { id: 'copy-protect-message', type: 'button', class: 'btn solid' }, 'Copy message');
    copyBtn.addEventListener('click', () => void copy(done.message));
    wrap.appendChild(
      el(
        'div',
        { class: 'box warn', id: 'protect-result' },
        el('p', { class: 'box-heading' }, `${label} · not sent`),
        el('p', { class: 'screen-sub', style: 'margin:0' }, done.note),
        el('div', null, copyBtn),
        el('pre', { class: 'handoff-pre', id: 'protect-message' }, done.message),
      ),
    );
    return wrap;
  }
  wrap.appendChild(untiedList(entries, state.protectSending));
  wrap.appendChild(el('p', { class: 'sub untied-note' }, UNTIED_NOTE));
  const chosen = chosenFiles(r, opts);
  const button = el('button', { id: 'protect-rest', type: 'button', class: 'btn solid', disabled: state.protectSending || !chosen.length }, state.protectSending ? 'Sending…' : `${label} →`);
  button.addEventListener('click', () => void handleProtect(r, label, opts));
  wrap.appendChild(el('div', { class: 'protect-actions' }, button));
  return wrap;
}

/** Sends `message`, or says why it was not sent: the note of an outcome to copy. */
async function send(message: string): Promise<string | null> {
  if (!host || !state.canSendMessage) return 'This host cannot take a message from the App. Copy it into your agent; no file has changed.';
  try {
    const result = await host.sendMessage({ role: 'user', content: [{ type: 'text', text: message }] });
    return (result as { isError?: boolean } | undefined)?.isError ? 'The host refused the message. Copy it into your agent; no file has changed.' : null;
  } catch (err) {
    return `The host did not confirm the message (${(err as Error).message || 'no answer'}). Check your chat first: paste it only if it is not there.`;
  }
}

async function handleProtect(r: AuditReview, label: string, opts: ProtectAllOptions): Promise<void> {
  const files = chosenFiles(r, opts);
  if (state.protectSending || state.protectOutcome || !files.length) return;
  // Locked before the first await: a second click finds `protectSending` set and sends nothing.
  state.protectSending = true;
  render();
  const message = buildProtectAllMessage(r, files, opts);
  const note = await send(message);
  state.protectSending = false;
  state.protectOutcome = note === null ? { mode: 'sent', files } : { mode: 'copy', files, message, note };
  render();
  focus(document.getElementById('protect-result'));
  announce(note === null ? `${label}: one message sent for ${plural(files.length, 'file', 'files')}.` : `${label}: not sent. ${note}`);
}

function kicker(r: AuditReview): HTMLElement {
  const bits = [r.project, r.commit ? r.commit.slice(0, 12) : 'no Git commit', ...(r.dirty ? ['uncommitted changes'] : []), r.reviewId];
  return el('div', { class: 'kicker' }, bits.join(' · '));
}

function severityPill(severity: FindingSeverity): HTMLElement {
  return el('span', { class: `sev-pill sev-${severity}`, 'data-severity': severity }, SEVERITY_LABEL[severity]);
}

function decide(f: ReviewFinding, decision: Decision, r: AuditReview): void {
  state.decisions.set(f.input.id, decision);
  const items = acceptable(r);
  const visible = state.severityFilter === 'all' ? items : items.filter((g) => g.input.severity === state.severityFilter);
  const atVisible = visible.indexOf(f);
  const nextVisible =
    atVisible >= 0
      ? [...visible.slice(atVisible + 1), ...visible.slice(0, atVisible)].find((g) => !state.decisions.has(g.input.id))
      : undefined;
  const at = items.indexOf(f);
  const next = nextVisible ?? [...items.slice(at + 1), ...items.slice(0, at)].find((g) => !state.decisions.has(g.input.id));
  if (next && state.severityFilter !== 'all' && next.input.severity !== state.severityFilter) {
    state.severityFilter = 'all';
  }
  state.open = next?.input.id ?? null;
  render();
  focus(next ? document.querySelector(`button.row-btn[data-finding-id="${CSS.escape(next.input.id)}"]`) : document.getElementById('complete-review'));
}

function runtimeSection(r: AuditReview): HTMLElement | null {
  const items = runtimeOnly(r);
  if (!items.length) return null;
  const body = el('div', { class: 'details-body' });
  for (const f of items) {
    body.appendChild(
      el(
        'div',
        { class: 'summary-item-row', 'data-finding-id': f.input.id },
        el(
          'div',
          { class: 'summary-item-head' },
          el('strong', null, f.input.title),
          el('span', { class: 'head-tags' }, f.input.severity ? severityPill(f.input.severity) : null, el('span', { class: 'tag warn' }, 'Needs runtime')),
        ),
        el('p', { class: 'item-reason' }, inline(f.input.explanation)),
        cited('Skill', f.doc),
        f.source ? cited('Code', f.source) : null,
      ),
    );
  }
  return el('details', { class: 'details-section', id: 'needs-runtime' }, el('summary', null, `Needs runtime (${items.length}) · cannot be accepted`), body);
}

function notCheckedSection(r: AuditReview): HTMLElement | null {
  if (!r.notChecked.length) return null;
  return el(
    'details',
    { class: 'details-section', id: 'not-checked' },
    el('summary', null, `Not checked (${r.notChecked.length})`),
    el('ul', { class: 'handoff-list' }, ...r.notChecked.map((n) => el('li', null, inline(n)))),
  );
}

function renderReview(r: AuditReview): HTMLElement {
  const wrap = el('div');
  const items = acceptable(r);
  const c = counts(r);
  wrap.appendChild(kicker(r));

  if (!items.length) {
    const cleanOpts: ProtectAllOptions = { fixedIds: [], fixesProtected: false, skippedIds: [] };
    const untied = eligibleFiles(r, cleanOpts).length > 0;
    wrap.appendChild(el('h1', { class: 'screen-title', tabindex: '-1' }, 'Nothing to fix'));
    wrap.appendChild(
      el(
        'p',
        { class: 'screen-sub' },
        `The audit found nothing in the audited documents that the code contradicts. ${untied ? 'No file changes unless you protect passages with unknown protection.' : 'No file will change.'}`,
      ),
    );
    wrap.append(
      ...[declaredTargetsSection(r), protectSection(r, PROTECT_BUTTONS.all, cleanOpts), runtimeSection(r), notCheckedSection(r)].filter(
        (x): x is HTMLElement => x !== null,
      ),
    );
    return wrap;
  }

  wrap.appendChild(el('h1', { class: 'screen-title', tabindex: '-1' }, 'Review changes'));
  const staleNote =
    r.stats && r.stats.auditedFiles > 0 && (r.stats.auditedFiles > 1 || r.auditedFiles !== undefined)
      ? `${r.stats.staleFiles}/${r.stats.auditedFiles} files stale (${r.stats.staleSharePct}%)`
      : null;
  const strip = [
    plural(items.length, 'finding', 'findings'),
    ...(staleNote ? [staleNote] : []),
    ...(runtimeOnly(r).length ? [`${runtimeOnly(r).length} need runtime`] : []),
    ...(r.notChecked.length ? [`${r.notChecked.length} not checked`] : []),
  ];
  wrap.appendChild(el('div', { class: 'summary-strip' }, el('span', null, strip.join(' · '))));
  wrap.appendChild(
    el(
      'div',
      { class: 'bar' },
      el('span', { class: 'count', role: 'status' }, `${c.decided} of ${c.total} reviewed`),
      el('span', { class: 'sub' }, `${c.acceptedIds.length} accepted · ${c.skippedIds.length} skipped`),
    ),
  );
  wrap.appendChild(el('progress', { class: 'review-progress', max: String(c.total), value: String(c.decided), 'aria-label': 'Review progress' }));

  const hasSeverities = items.some((f) => f.input.severity !== undefined);
  if (hasSeverities) {
    const filterBar = el('div', { class: 'filter-bar', id: 'severity-filter', role: 'group', 'aria-label': 'Filter by severity' });
    const filterOptions: Array<{ key: SeverityFilter; label: string }> = [
      { key: 'all', label: `All (${items.length})` },
      ...FINDING_SEVERITIES.map((sev) => ({
        key: sev as SeverityFilter,
        count: items.filter((f) => f.input.severity === sev).length,
      }))
        .filter((x) => x.count > 0)
        .map((x) => ({ key: x.key, label: `${SEVERITY_LABEL[x.key as FindingSeverity]} (${x.count})` })),
    ];
    for (const opt of filterOptions) {
      const active = state.severityFilter === opt.key;
      const btn = el(
        'button',
        {
          type: 'button',
          class: `filter-chip${active ? ' active' : ''}${opt.key !== 'all' ? ` sev-${opt.key}` : ''}`,
          'data-filter': opt.key,
          'aria-pressed': active ? 'true' : 'false',
        },
        opt.label,
      );
      btn.addEventListener('click', () => {
        state.severityFilter = opt.key;
        const visible = opt.key === 'all' ? items : items.filter((f) => f.input.severity === opt.key);
        if (state.open && !visible.some((f) => f.input.id === state.open)) {
          state.open = visible.find((f) => !state.decisions.has(f.input.id))?.input.id ?? visible[0]?.input.id ?? null;
        }
        render();
        document.querySelector<HTMLElement>(`#severity-filter [data-filter="${opt.key}"]`)?.focus({ preventScroll: true });
      });
      filterBar.appendChild(btn);
    }
    wrap.appendChild(filterBar);
  }

  const visibleItems = state.severityFilter === 'all' ? items : items.filter((f) => f.input.severity === state.severityFilter);

  visibleItems.forEach((f) => {
    const i = items.indexOf(f);
    const id = f.input.id;
    const saved = state.decisions.get(id);
    const isOpen = state.open === id;
    const article = el('article', {
      class: `review-item${isOpen ? ' open' : ''}${saved === 'accepted' ? ' yes' : ''}`,
      'data-finding-id': id,
      ...(f.input.severity ? { 'data-severity': f.input.severity } : {}),
    });
    const row = el(
      'button',
      { type: 'button', class: 'row-btn', 'data-finding-id': id, 'aria-expanded': isOpen ? 'true' : 'false' },
      el('span', { class: 'ball', 'aria-hidden': 'true' }, saved === 'accepted' ? '✓' : saved === 'skipped' ? '–' : String(i + 1)),
      el('span', { class: 'row-title' }, f.input.title),
      f.input.severity ? severityPill(f.input.severity) : null,
      el('span', { class: saved === 'accepted' ? 'row-status included' : 'row-status' }, saved === 'accepted' ? 'Accepted' : saved === 'skipped' ? 'Skipped' : 'Needs review'),
      chevron('chev', 'down'),
    );
    row.addEventListener('click', () => {
      state.open = state.open === id ? null : id;
      render();
      focus(document.querySelector(`button.row-btn[data-finding-id="${CSS.escape(id)}"]`));
    });
    article.appendChild(row);
    if (isOpen) {
      const body = el('div', { class: 'item-body' }, el('p', { class: 'item-reason' }, inline(f.input.explanation)));
      body.appendChild(el('div', { class: 'file-label' }, formatRange(f.doc)));
      if (f.fix) body.appendChild(diffBox(f.fix.diff, true));
      else body.appendChild(el('div', { class: 'banner' }, 'No replacement given: if you accept it, the agent changes only these lines.'));
      body.appendChild(
        el(
          'details',
          { class: 'sub-disclosure' },
          el('summary', null, 'Skill and code lines'),
          el('div', { class: 'evidence-grid two-col' }, cited('Skill', f.doc), f.source ? cited('Code', f.source) : null),
        ),
      );
      const skip = el('button', { type: 'button', class: 'btn thin', 'data-mark': 'skipped' }, 'Skip');
      skip.addEventListener('click', () => decide(f, 'skipped', r));
      const accept = el('button', { type: 'button', class: 'btn solid', 'data-mark': 'accepted' }, '✓ Accept');
      accept.addEventListener('click', () => decide(f, 'accepted', r));
      body.appendChild(el('div', { class: 'controls' }, skip, accept));
      article.appendChild(body);
    }
    wrap.appendChild(article);
  });

  wrap.append(...[runtimeSection(r), notCheckedSection(r)].filter((x): x is HTMLElement => x !== null));

  const complete = el('button', { id: 'complete-review', type: 'button', class: 'btn solid', disabled: !c.allDecided }, 'Complete review →');
  complete.addEventListener('click', () => {
    if (!counts(r).allDecided) return;
    // Fix & protect is the default; with nothing accepted, only Leave unchanged is offered.
    if (!counts(r).acceptedIds.length) state.choice = 'leave_unchanged';
    else if (state.choice === 'leave_unchanged' && !state.choiceMade) state.choice = 'fix_and_protect';
    go('next');
  });
  wrap.appendChild(
    el('footer', { class: 'action-footer' }, el('span', { class: 'sub' }, c.allDecided ? 'Reopen any change to revise your decision.' : 'Accept or skip each change to continue.'), complete),
  );
  return wrap;
}

function fileRow(fc: FileChange): HTMLElement {
  return el(
    'details',
    { class: 'file-row', 'data-file-path': fc.path },
    el(
      'summary',
      { class: 'file-summary' },
      el('span', { class: 'file-summary-left' }, chevron('file-chev', 'right'), el('span', { class: 'file-row-path' }, breakablePath(fc.path))),
      el('span', { class: 'file-counts' }, el('span', { class: 'count-add' }, `+${fc.added}`), el('span', { class: 'count-del' }, `${MINUS}${fc.removed}`)),
    ),
    el('div', { class: 'file-diff-body' }, diffBox(fc.diff, false)),
  );
}

function renderNext(r: AuditReview): HTMLElement {
  const wrap = el('div');
  const c = counts(r);
  const files = fileChanges(acceptedFindings(r));
  wrap.appendChild(kicker(r));
  wrap.appendChild(el('h1', { class: 'screen-title', tabindex: '-1' }, 'Next step'));
  wrap.appendChild(el('p', { class: 'screen-sub' }, `${c.acceptedIds.length} accepted · ${c.skippedIds.length} skipped`));

  if (!c.acceptedIds.length) {
    wrap.appendChild(el('div', { class: 'box' }, el('p', { class: 'screen-sub', style: 'margin:0' }, 'You skipped every change. Go back to include one, or proceed with no file changed.')));
  } else {
    const heading = state.choice === 'leave_unchanged' ? 'Proposed changes · no file will change' : `Files (${files.length})`;
    wrap.appendChild(el('div', { class: 'section-kicker' }, el('span', null, heading)));
    wrap.appendChild(el('div', { class: 'file-list', id: 'affected-files-list' }, ...files.map(fileRow)));
  }

  // Fix & protect all only while some eligible passage remains after accepted fixes and skipped exclusions.
  const nextOpts: ProtectAllOptions = { fixedIds: c.acceptedIds, fixesProtected: true, skippedIds: c.skippedIds };
  const nextEligible = eligibleFiles(r, nextOpts);
  const canProtectAll = nextEligible.length > 0 && !state.protectOutcome;
  if (state.choice === 'fix_and_protect_all' && !canProtectAll) {
    state.choice = c.acceptedIds.length ? 'fix_and_protect' : 'leave_unchanged';
  }
  const offered = (Object.keys(CHOICES) as Choice[]).filter((v) => v !== 'fix_and_protect_all' || canProtectAll);
  const options = offered.map((value) => ({ value, ...CHOICES[value] }));
  const fieldset = el('fieldset', { class: 'choice-group' }, el('legend', { class: 'visually-hidden' }, 'Choose the next step'));
  for (const opt of c.acceptedIds.length ? options : options.filter((o) => o.value === 'leave_unchanged')) {
    const selected = state.choice === opt.value;
    const inputId = `outcome-${opt.value}`;
    const radio = el('input', { id: inputId, type: 'radio', name: 'outcome', value: opt.value, checked: selected, 'aria-describedby': `${inputId}-desc` });
    const select = () => {
      if (state.choice === opt.value) return;
      state.choice = opt.value;
      state.choiceMade = true;
      render();
      announce(`${opt.title}: ${opt.short}`);
      document.getElementById(inputId)?.focus({ preventScroll: true });
    };
    radio.addEventListener('change', select);
    const card = el(
      'div',
      { class: selected ? 'choice-card selected' : 'choice-card', 'data-choice': opt.value },
      radio,
      el(
        'div',
        { class: 'choice-card-body' },
        el('label', { class: 'choice-card-title', for: inputId }, opt.title),
        el('small', { id: `${inputId}-desc`, class: 'choice-desc' }, opt.short),
      ),
    );
    card.addEventListener('click', (ev) => {
      if (ev.target !== radio) select();
    });
    fieldset.appendChild(card);
  }
  wrap.appendChild(fieldset);
  if (c.acceptedIds.length && state.choice === 'fix_and_protect_all' && nextEligible.length) {
    wrap.appendChild(el('div', { class: 'section-kicker' }, el('span', { id: 'untied-heading' }, PROTECTION_UNKNOWN_HEADING)));
    wrap.appendChild(untiedList(nextEligible, state.sending));
    wrap.appendChild(el('p', { class: 'sub untied-note' }, UNTIED_NOTE));
  }

  const back = el('button', { id: 'back-to-review', type: 'button', class: 'btn', disabled: state.sending }, '← Back to review');
  back.addEventListener('click', () => {
    state.open = null;
    go('review');
  });
  const proceed = el('button', { id: 'proceed', type: 'button', class: 'btn solid', disabled: state.sending }, state.sending ? 'Sending…' : 'Proceed →');
  proceed.addEventListener('click', () => void handleProceed(r));
  wrap.appendChild(el('footer', { class: 'action-footer' }, back, proceed));
  return wrap;
}

async function handleProceed(r: AuditReview): Promise<void> {
  if (state.sending || state.outcome) return;
  const c = counts(r);
  const choice: Choice = c.acceptedIds.length ? state.choice : 'leave_unchanged';
  if (choice === 'leave_unchanged') {
    state.outcome = { mode: 'left' };
    go('done');
    return;
  }
  // Locked before the first await: a second click finds `sending` set and sends nothing.
  state.sending = true;
  render();
  const protect = choice === 'fix_and_protect_all' ? 'all' : choice === 'fix_and_protect' ? 'fixed' : 'none';
  const protectFiles =
    protect === 'all' ? chosenFiles(r, { fixedIds: c.acceptedIds, fixesProtected: true, skippedIds: c.skippedIds }) : [];
  const message = buildHandoffMessage(r, { acceptedIds: c.acceptedIds, skippedIds: c.skippedIds, protect, files: protectFiles });
  const files = fileChanges(acceptedFindings(r));
  const note = await send(message);
  state.outcome = note === null ? { mode: 'sent', choice, message, files } : { mode: 'copy', choice, message, files, note };
  state.sending = false;
  go('done');
}

async function copy(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    state.banner = 'Copied the message.';
  } catch {
    state.banner = 'The clipboard is not available here: select the message and copy it.';
  }
  render();
}

function fileList(files: FileChange[]): HTMLElement {
  return el('ul', { class: 'handoff-list' }, ...files.map((f) => el('li', null, el('code', null, f.path), ` (+${f.added} ${MINUS}${f.removed})`)));
}

function renderDone(r: AuditReview): HTMLElement {
  const wrap = el('div');
  const outcome = state.outcome;
  wrap.appendChild(kicker(r));
  const c = counts(r);
  const declared = declaredTargetsSection(r);
  if (!outcome || outcome.mode === 'left') {
    wrap.appendChild(el('h1', { class: 'screen-title', tabindex: '-1' }, 'Review complete'));
    wrap.appendChild(el('div', { class: 'box accent' }, el('p', { class: 'box-heading accent' }, 'No changes requested'), el('p', { class: 'screen-sub', style: 'margin:0' }, state.protectOutcome?.mode === 'sent' ? 'No fix was sent to your agent.' : 'Nothing was sent to your agent and no file changed.')));
    if (declared) wrap.appendChild(declared);
    const rest = protectSection(r, PROTECT_BUTTONS.rest, { fixedIds: [], fixesProtected: false, skippedIds: c.skippedIds });
    if (rest) wrap.appendChild(rest);
    const back = el('button', { id: 'back-to-review', type: 'button', class: 'btn thin wide' }, '← Back to review');
    back.addEventListener('click', () => {
      state.outcome = null;
      state.open = null;
      go('review');
    });
    wrap.appendChild(back);
    return wrap;
  }
  const label = CHOICES[outcome.choice].title;
  // After Fix & protect all, the rest is protected already.
  const rest =
    outcome.choice === 'fix_and_protect_all'
      ? null
      : protectSection(r, PROTECT_BUTTONS.rest, {
          fixedIds: c.acceptedIds,
          fixesProtected: outcome.choice === 'fix_and_protect',
          skippedIds: c.skippedIds,
        });
  const skipped = c.skippedIds.length;
  if (outcome.mode === 'sent') {
    wrap.appendChild(el('h1', { class: 'screen-title', tabindex: '-1' }, 'Sent to your agent'));
    wrap.appendChild(
      el(
        'div',
        { class: 'box accent' },
        el('p', { class: 'box-heading accent' }, `${label} · one message sent`),
        el(
          'p',
          { class: 'screen-sub', style: 'margin:0' },
          inline(`Your agent checks the findings with \`${TOOL_NAMES.check}\` before it edits. ${rest ? 'This review sends nothing more unless you protect the rest.' : 'This review sends nothing more.'}`),
        ),
        outcome.files.length ? fileList(outcome.files) : null,
        skipped ? el('div', { class: 'sub' }, `${plural(skipped, 'skipped finding stays', 'skipped findings stay')} as ${skipped === 1 ? 'it is' : 'they are'}.`) : null,
      ),
    );
  } else {
    wrap.appendChild(el('h1', { class: 'screen-title', tabindex: '-1' }, 'Copy the message for your agent'));
    const copyBtn = el('button', { id: 'copy-message', type: 'button', class: 'btn solid' }, 'Copy message');
    copyBtn.addEventListener('click', () => void copy(outcome.message));
    wrap.appendChild(
      el(
        'div',
        { class: 'box warn' },
        el('p', { class: 'box-heading' }, `${label} · not sent`),
        el('p', { class: 'screen-sub', style: 'margin:0' }, outcome.note),
        el('div', null, copyBtn),
        el('pre', { class: 'handoff-pre', id: 'handoff-message' }, outcome.message),
      ),
    );
  }
  if (declared) wrap.appendChild(declared);
  if (rest) wrap.appendChild(rest);
  const summary = el('button', { id: 'view-review-summary', type: 'button', class: 'btn thin wide' }, 'View review summary');
  summary.addEventListener('click', () => go('summary'));
  wrap.appendChild(summary);
  return wrap;
}

function renderSummary(r: AuditReview): HTMLElement {
  const wrap = el('div');
  const back = el('button', { id: 'summary-back', type: 'button', class: 'btn tiny thin', style: 'margin-bottom:12px' }, '← Back');
  back.addEventListener('click', () => go('done'));
  wrap.append(back, kicker(r), el('h1', { class: 'screen-title', tabindex: '-1' }, 'Review summary'));
  const c = counts(r);
  wrap.appendChild(el('p', { class: 'screen-sub' }, `Read-only · ${c.acceptedIds.length} accepted · ${c.skippedIds.length} skipped`));
  for (const f of acceptable(r)) {
    const accepted = state.decisions.get(f.input.id) === 'accepted';
    wrap.appendChild(
      el(
        'div',
        { class: 'summary-item-row', 'data-finding-id': f.input.id },
        el(
          'div',
          { class: 'summary-item-head' },
          el('strong', null, f.input.title),
          el('span', { class: 'head-tags' }, f.input.severity ? severityPill(f.input.severity) : null, el('span', { class: accepted ? 'tag accent' : 'tag' }, accepted ? 'Accepted' : 'Skipped')),
        ),
        el('div', { class: 'file-label', style: 'margin:0' }, formatRange(f.doc)),
        el('p', { class: 'item-reason', style: 'margin:0' }, inline(f.input.explanation)),
      ),
    );
  }
  wrap.append(...[runtimeSection(r), notCheckedSection(r)].filter((x): x is HTMLElement => x !== null));
  return wrap;
}

function render(): void {
  document.documentElement.setAttribute('data-theme', 'dark');
  const root = document.getElementById('app');
  if (!root) return;
  const shell = el('div', { class: 'app-shell' });
  shell.appendChild(el('header', { class: 'header' }, el('div', { class: 'brand-mark' }, mark(), el('span', null, 'SkillUnit ', el('span', { class: 'accent' }, 'Audit')))));
  if (state.banner) shell.appendChild(el('div', { class: 'banner accent', role: 'status' }, state.banner));
  const main = el('main');
  const r = state.review;
  if (!r) {
    main.appendChild(
      el(
        'div',
        { class: 'box' },
        el('h1', { class: 'screen-title', tabindex: '-1' }, state.failure ? 'No review' : 'SkillUnit Audit'),
        el('p', { class: 'screen-sub', style: 'margin:0' }, state.failure ?? `Waiting for the result of ${TOOL_NAMES.review}.`),
      ),
    );
  } else if (state.screen === 'next') main.appendChild(renderNext(r));
  else if (state.screen === 'done') main.appendChild(renderDone(r));
  else if (state.screen === 'summary') main.appendChild(renderSummary(r));
  else main.appendChild(renderReview(r));
  shell.appendChild(main);
  shell.appendChild(el('div', { class: 'meta-note' }, 'Read-only review · only your agent edits files, after Proceed'));
  shell.appendChild(el('div', { id: 'live-announcer', class: 'visually-hidden', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' }, state.announcement));
  root.replaceChildren(shell);
}

/** A tool result: the review, or the text of a result that has none. */
function receive(result: { structuredContent?: unknown; content?: unknown }): void {
  const review = (result.structuredContent as { review?: AuditReview } | undefined)?.review;
  if (review && Array.isArray(review.findings)) {
    if (state.review?.reviewId === review.reviewId) return;
    state.review = review;
    state.failure = null;
    state.decisions = new Map();
    state.severityFilter = 'all';
    state.outcome = null;
    state.protectFiles = new Set((review.passages ?? []).filter((f) => f.untied.length).map((f) => f.path));
    state.protectOutcome = null;
    state.protectSending = false;
    state.choice = 'leave_unchanged';
    state.open = acceptable(review)[0]?.input.id ?? null;
    state.screen = 'review';
  } else if (!state.review) {
    const text = (result.content as Array<{ type: string; text?: string }> | undefined)?.find((c) => c.type === 'text')?.text;
    state.failure = text ?? 'The tool result carried no review.';
  }
  render();
}

async function connect(): Promise<void> {
  if (window.parent === window) return;
  const app = new App({ name: 'skillunit-audit-ui', version: UI_VERSION });
  app.ontoolresult = receive;
  app.onhostcontextchanged = () => document.documentElement.setAttribute('data-theme', 'dark');
  try {
    await app.connect();
    host = app;
    state.canSendMessage = Boolean(app.getHostCapabilities()?.message);
    render();
  } catch {
    // Not inside a host: the page stays on its waiting screen.
  }
}

render();
void connect();
