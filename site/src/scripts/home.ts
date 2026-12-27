import {
  apiLines,
  auditAgents,
  auditFindings,
  demoViews,
  docZones,
  firstUnitState,
  heroState,
  hybridCopyPayload,
  hybridSrcLines,
  hybridUnits,
  type DemoView,
  type DiffLine,
  type HybridScenario,
  type HybridZoneId,
} from '../data/home';

function low(name: string): string {
  return /[./]/.test(name) ? name : name.charAt(0).toLowerCase() + name.slice(1);
}

function renderDiffLines(container: HTMLElement | null, lines: readonly DiffLine[]): void {
  if (!container) return;
  const frag = document.createDocumentFragment();
  for (const item of lines) {
    const row = document.createElement('div');
    row.className = item.c ? `l ${item.c}` : 'l';

    const gutter = document.createElement('span');
    gutter.className = 'k';
    gutter.setAttribute('aria-hidden', 'true');
    gutter.textContent = item.k;

    const text = document.createElement('span');
    text.className = 't';

    if (item.sr) {
      const sr = document.createElement('span');
      sr.className = 'sr';
      sr.textContent = item.sr;
      text.appendChild(sr);
    }

    if (item.a) text.appendChild(document.createTextNode(item.a));

    const mark = document.createElement('mark');
    mark.textContent = item.h;
    text.appendChild(mark);

    if (item.z) text.appendChild(document.createTextNode(item.z));

    row.append(gutter, text);
    frag.appendChild(row);
  }
  container.replaceChildren(frag);
}

function isVisible(el: HTMLElement): boolean {
  return el.offsetParent !== null;
}

function initHome(): void {
  const root = document.querySelector<HTMLElement>('.su');
  if (!root) return;

  const liveStatus = root.querySelector<HTMLElement>('[data-live-status]');
  let liveSeq = 0;

  const announce = (msg: string): number => {
    liveSeq += 1;
    if (liveStatus) {
      liveStatus.textContent = '';
      // Ensure repeated identical messages are re-announced by screen readers.
      window.requestAnimationFrame(() => {
        if (liveStatus) liveStatus.textContent = msg;
      });
    }
    return liveSeq;
  };

  // --- Copy engine ---
  const copyTimers = new Map<string, number>();

  const setCopyButtonIdle = (btn: HTMLButtonElement): void => {
    const name = btn.dataset.copyName ?? 'text';
    const label = `Copy ${low(name)}`;
    btn.classList.remove('copied', 'error');
    btn.setAttribute('aria-label', label);
    btn.title = label;
  };

  const runCopy = async (
    targetBtn: HTMLButtonElement,
    copyId: string,
    value: string,
    name: string,
    announceName?: string,
    selectionRoot?: Element | null,
    restoreFocusTo?: HTMLElement,
  ): Promise<void> => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(value);
      ok = true;
    } catch {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
      ta.remove();
      (restoreFocusTo ?? targetBtn).focus({ preventScroll: true });
    }

    if (!ok) {
      const box = selectionRoot ?? targetBtn.closest('[data-copybox]');
      if (box) {
        const src = Array.from(box.querySelectorAll<HTMLElement>('[data-copytext]')).find(
          (node) => node.closest('[data-copybox]') === box && isVisible(node),
        );
        if (src) {
          const range = document.createRange();
          range.selectNodeContents(src);
          const sel = window.getSelection();
          sel?.removeAllRanges();
          sel?.addRange(range);
        }
      }
    }

    targetBtn.classList.remove('copied', 'error');
    targetBtn.classList.add(ok ? 'copied' : 'error');
    const aria = ok
      ? `Copied ${low(name)}`
      : 'Copy failed, press Ctrl+C or Command+C';
    targetBtn.setAttribute('aria-label', aria);
    targetBtn.title = aria;

    const seq = announce(
      ok
        ? `Copied ${low(announceName ?? name)}`
        : 'Copy failed. The text is selected. Press Ctrl+C or Command+C.',
    );

    const prevTimer = copyTimers.get(copyId);
    if (prevTimer !== undefined) window.clearTimeout(prevTimer);

    const timer = window.setTimeout(() => {
      setCopyButtonIdle(targetBtn);
      copyTimers.delete(copyId);
      if (liveStatus && liveSeq === seq) {
        liveStatus.textContent = '';
      }
    }, ok ? 2000 : 8000);
    copyTimers.set(copyId, timer);
  };

  root.querySelectorAll<HTMLButtonElement>('[data-copy-btn]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const copyId = btn.dataset.copyId ?? '';
      const value = btn.dataset.copyValue ?? '';
      const name = btn.dataset.copyName ?? 'text';
      void runCopy(btn, copyId, value, name);
    });
  });

  // --- Mobile popover navigation menu ---
  const menuBtn = root.querySelector<HTMLButtonElement>('[data-menu]');
  const menuEl = document.getElementById('su-menu');
  const hasNativePopover = Object.hasOwn(HTMLElement.prototype, 'popover');

  const syncMenuButton = (open: boolean): void => {
    if (!menuBtn) return;
    menuBtn.setAttribute('aria-expanded', String(open));
    menuBtn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  };

  const closeMenu = (): void => {
    if (!menuEl) return;
    if (hasNativePopover) {
      if (menuEl.matches(':popover-open')) {
        menuEl.hidePopover();
      }
    } else if (menuEl.classList.contains(':popover-open')) {
      menuEl.classList.remove(':popover-open');
      syncMenuButton(false);
    }
  };

  if (menuEl && menuBtn) {
    if (hasNativePopover) {
      const onPopoverToggle = (event: Event): void => {
        const toggleEvent = event as ToggleEvent;
        syncMenuButton(toggleEvent.newState === 'open');
      };
      menuEl.addEventListener('beforetoggle', onPopoverToggle);
      menuEl.addEventListener('toggle', onPopoverToggle);
    } else {
      // Lightweight fallback for browsers lacking Popover API
      menuBtn.addEventListener('click', () => {
        const open = !menuEl.classList.contains(':popover-open');
        menuEl.classList.toggle(':popover-open', open);
        syncMenuButton(open);
      });
      document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && menuEl.classList.contains(':popover-open')) {
          event.preventDefault();
          closeMenu();
          menuBtn.focus();
        }
      });
    }

    menuEl.querySelectorAll('a').forEach((link) => {
      link.addEventListener('click', () => closeMenu());
    });

    const desktopMedia = window.matchMedia('(min-width: 641px)');
    desktopMedia.addEventListener('change', (event) => {
      if (event.matches) closeMenu();
    });
  }

  // --- Smooth anchor scrolling & focus management ---
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  const bindNav = (selector: string, targetId: string, focusFn?: () => HTMLElement | null): void => {
    root.querySelectorAll<HTMLAnchorElement>(selector).forEach((link) => {
      link.addEventListener('click', (event) => {
        const target = targetId === 'top' ? root : root.querySelector<HTMLElement>(`#${targetId}`);
        if (!target) return;
        event.preventDefault();
        closeMenu();
        target.scrollIntoView({
          behavior: reducedMotion.matches ? 'auto' : 'smooth',
          block: 'start',
        });
        const focusEl = focusFn?.();
        if (focusEl) {
          focusEl.focus({ preventScroll: true });
        }
      });
    });
  };

  const findVisibleAgentControl = (): HTMLElement | null => {
    const controls = Array.from(
      root.querySelectorAll<HTMLElement>('#su-installer .chip, #su-installer select'),
    );
    return controls.find(isVisible) ?? null;
  };

  bindNav('[data-nav-top]', 'top');
  bindNav('[data-back-top]', 'top', () => root.querySelector<HTMLElement>('#su-cta-audit'));
  bindNav('[data-nav-audit]', 'audit', findVisibleAgentControl);
  bindNav('[data-nav-units]', 'target', () => root.querySelector<HTMLElement>('#su-target-h'));
  bindNav('[data-nav-hybrid]', 'hybrid', () => root.querySelector<HTMLElement>('#su-hy-h'));

  // --- Hero Demo ---
  const heroDemo = root.querySelector<HTMLElement>('[data-hero-demo]');
  if (heroDemo) {
    const viewBtns = Array.from(heroDemo.querySelectorAll<HTMLButtonElement>('[data-hero-view]'));
    const cmdEl = heroDemo.querySelector<HTMLElement>('[data-hero-cmd]');
    const valEl = heroDemo.querySelector<HTMLElement>('[data-hero-val]');
    const aEl = heroDemo.querySelector<HTMLElement>('[data-hero-a]');
    const bEl = heroDemo.querySelector<HTMLElement>('[data-hero-b]');
    const sumEl = heroDemo.querySelector<HTMLElement>('[data-hero-sum]');

    const renderHero = (view: DemoView): void => {
      const state = heroState(view);
      viewBtns.forEach((btn) => {
        btn.setAttribute('aria-pressed', String(btn.dataset.heroView === view));
      });
      if (cmdEl) cmdEl.textContent = state.cmd;
      if (valEl) {
        if (state.changed) {
          valEl.replaceChildren(
            document.createTextNode('DEFAULT_RETRIES = '),
            Object.assign(document.createElement('del'), { textContent: '3' }),
            document.createTextNode(' '),
            Object.assign(document.createElement('ins'), { textContent: '5' }),
          );
        } else {
          valEl.textContent = 'DEFAULT_RETRIES = 3';
        }
      }
      renderDiffLines(aEl, state.a);
      renderDiffLines(bEl, state.b);
      if (sumEl) sumEl.textContent = state.sum;
    };

    viewBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const view = btn.dataset.heroView as DemoView | undefined;
        if (view) renderHero(view);
      });
    });
  }

  // --- Evidence mobile project expansion ---
  const projToggle = root.querySelector<HTMLButtonElement>('[data-proj-toggle]');
  const projList = document.getElementById('su-projects');
  if (projToggle && projList) {
    projToggle.addEventListener('click', () => {
      const open = !projList.classList.contains('all');
      projList.classList.toggle('all', open);
      projToggle.setAttribute('aria-expanded', String(open));
      projToggle.textContent = open ? 'Show fewer' : 'Show all 6';
    });
  }

  // --- Audit Installer ---
  const installer = root.querySelector<HTMLElement>('[data-audit-installer]');
  if (installer) {
    const chips = Array.from(installer.querySelectorAll<HTMLButtonElement>('[data-agent-chip]'));
    const select = installer.querySelector<HTMLSelectElement>('[data-agent-select]');
    const cmdPre = installer.querySelector<HTMLElement>('[data-agent-cmd]');
    const copyBtn = installer.querySelector<HTMLButtonElement>('[data-agent-copy]');
    const cmdBox = cmdPre?.closest('[data-copybox]') ?? null;

    const selectAgent = (name: string): (typeof auditAgents)[number] | undefined => {
      const agent = auditAgents.find((item) => item.name === name);
      if (!agent) return undefined;

      chips.forEach((chip) => {
        chip.setAttribute('aria-pressed', String(chip.dataset.agentChip === agent.name));
      });
      if (select && select.value !== agent.name) {
        select.value = agent.name;
      }
      if (cmdPre) cmdPre.textContent = agent.shown;
      if (copyBtn) {
        copyBtn.dataset.copyValue = agent.command;
        copyBtn.dataset.umamiEventAgent = agent.name;
      }
      return agent;
    };

    chips.forEach((chip) => {
      chip.addEventListener('click', () => {
        const name = chip.dataset.agentChip;
        if (!name) return;
        const agent = selectAgent(name);
        if (agent && copyBtn) {
          const announceName =
            agent.name === 'Other' ? 'Install command' : `Install command for ${agent.name}`;
          void runCopy(copyBtn, 'agent', agent.command, 'Install command', announceName, cmdBox, chip);
        }
      });
    });

    select?.addEventListener('change', () => {
      selectAgent(select.value);
    });
  }

  // --- Audit Review ---
  const review = root.querySelector<HTMLElement>('[data-audit-review]');
  if (review) {
    type FindingId = (typeof auditFindings)[number]['id'];
    let openId: FindingId = 'grading';
    let fixed = false;
    const dec: Partial<Record<FindingId, 'a' | 's'>> = {};

    const findingBtns = Array.from(review.querySelectorAll<HTMLButtonElement>('[data-finding]'));
    const findingPanels = Array.from(review.querySelectorAll<HTMLElement>('[data-finding-panel]'));
    const decideBtns = Array.from(review.querySelectorAll<HTMLButtonElement>('[data-decide]'));
    const msgEl = review.querySelector<HTMLElement>('[data-audit-msg]');
    const nextLink = review.querySelector<HTMLAnchorElement>('[data-audit-next]');
    const resetBtn = review.querySelector<HTMLButtonElement>('[data-audit-reset]');
    const fixBtn = review.querySelector<HTMLButtonElement>('[data-audit-fix]');

    const renderReview = (): void => {
      const decisions = auditFindings.map((item) => dec[item.id]);
      const acc = decisions.filter((d) => d === 'a').length;
      const skp = decisions.filter((d) => d === 's').length;

      findingBtns.forEach((btn) => {
        const id = btn.dataset.finding as FindingId;
        btn.setAttribute('aria-expanded', String(id === openId));
        const statusEl = btn.querySelector<HTMLElement>(`[data-finding-status="${id}"]`);
        if (statusEl) {
          const d = dec[id];
          statusEl.textContent = d === 'a' ? '✓ Accepted' : d === 's' ? 'Skipped' : 'Not reviewed';
          statusEl.classList.toggle('is-accepted', d === 'a');
        }
      });

      findingPanels.forEach((panel) => {
        const id = panel.dataset.findingPanel as FindingId;
        panel.hidden = id !== openId;
      });

      decideBtns.forEach((btn) => {
        const id = btn.dataset.decideId as FindingId;
        const kind = btn.dataset.decide as 'a' | 's';
        btn.setAttribute('aria-pressed', String(dec[id] === kind));
      });

      if (msgEl) {
        if (fixed) {
          msgEl.textContent = `Simulation complete. In a real audit, your agent would now apply ${acc} ${acc === 1 ? 'edit' : 'edits'}, add tests for ${acc === 1 ? 'it' : 'them'} and leave everything else unchanged.`;
        } else if (acc + skp > 0) {
          msgEl.textContent = `${acc} accepted, ${skp} skipped. Your agent receives these decisions when you select Fix & protect.`;
        } else {
          msgEl.textContent =
            'Accept or skip each finding. Your agent receives only your decisions. This demo changes no files.';
        }
      }

      if (nextLink) nextLink.hidden = !fixed;
      if (resetBtn) resetBtn.hidden = acc + skp === 0;
      if (fixBtn) fixBtn.disabled = acc === 0 || fixed;
    };

    findingBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.finding as FindingId | undefined;
        if (!id) return;
        openId = id;
        renderReview();
      });
    });

    decideBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.decideId as FindingId | undefined;
        const kind = btn.dataset.decide as 'a' | 's' | undefined;
        if (!id || !kind) return;

        dec[id] = kind;
        fixed = false;

        const at = auditFindings.findIndex((item) => item.id === id);
        const ordered = [...auditFindings.slice(at + 1), ...auditFindings.slice(0, at)];
        const next = ordered.find((item) => !dec[item.id]);
        openId = next ? next.id : id;
        renderReview();

        if (next) {
          const nextBtn = review.querySelector<HTMLButtonElement>(`[data-finding="${next.id}"]`);
          if (nextBtn) {
            nextBtn.focus({ preventScroll: true });
            const top = nextBtn.getBoundingClientRect().top;
            if (top < 76) {
              window.scrollBy({ top: top - 84 });
            }
          }
        }
      });
    });

    fixBtn?.addEventListener('click', () => {
      fixed = true;
      renderReview();
    });

    resetBtn?.addEventListener('click', () => {
      for (const item of auditFindings) {
        delete dec[item.id];
      }
      fixed = false;
      openId = 'grading';
      renderReview();
    });
  }

  // --- First Unit Demo ---
  const unitDemo = root.querySelector<HTMLElement>('[data-unit-demo]');
  if (unitDemo) {
    const stepBtns = Array.from(unitDemo.querySelectorAll<HTMLButtonElement>('[data-unit-step]'));
    const srcEl = unitDemo.querySelector<HTMLElement>('[data-unit-src]');
    const docEl = unitDemo.querySelector<HTMLElement>('[data-unit-doc]');
    const cmdEl = unitDemo.querySelector<HTMLElement>('[data-unit-cmd]');
    const msgEl = unitDemo.querySelector<HTMLElement>('[data-unit-msg]');

    const renderUnitDemo = (step: 1 | 2 | 3): void => {
      const state = firstUnitState(step);
      stepBtns.forEach((btn) => {
        btn.setAttribute('aria-pressed', String(Number(btn.dataset.unitStep) === step));
      });
      renderDiffLines(srcEl, state.src);
      renderDiffLines(docEl, state.doc);
      if (cmdEl) cmdEl.textContent = state.cmd;
      if (msgEl) {
        msgEl.textContent = state.msg;
        msgEl.classList.toggle('is-err', state.isError);
      }
    };

    stepBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const step = Number(btn.dataset.unitStep) as 1 | 2 | 3;
        if (step === 1 || step === 2 || step === 3) renderUnitDemo(step);
      });
    });
  }

  // --- Hybrid Docs Demo ---
  const hybridDemo = root.querySelector<HTMLElement>('[data-hybrid-demo]');
  if (hybridDemo) {
    let scenario: HybridScenario = 'retries';
    let view: DemoView = 'preview';
    let selectedZone: HybridZoneId = 'retries';

    const scenarioBtns = Array.from(
      hybridDemo.querySelectorAll<HTMLButtonElement>('[data-hy-scenario]'),
    );
    const viewBtns = Array.from(hybridDemo.querySelectorAll<HTMLButtonElement>('[data-hy-view]'));
    const resetBtn = hybridDemo.querySelector<HTMLButtonElement>('[data-hy-reset]');
    const srcEl = hybridDemo.querySelector<HTMLElement>('[data-hy-src]');
    const cmdEl = hybridDemo.querySelector<HTMLElement>('[data-hy-cmd]');
    const sumEl = hybridDemo.querySelector<HTMLElement>('[data-hy-sum]');
    const exitEl = hybridDemo.querySelector<HTMLElement>('[data-hy-exit]');
    const copyABtn = hybridDemo.querySelector<HTMLButtonElement>('[data-hy-copy-a]');
    const copyBBtn = hybridDemo.querySelector<HTMLButtonElement>('[data-hy-copy-b]');
    const zoneRows = Array.from(hybridDemo.querySelectorAll<HTMLElement>('[data-hy-zone-row]'));
    const zoneBtns = Array.from(hybridDemo.querySelectorAll<HTMLButtonElement>('[data-hy-zone]'));
    const inlineInsps = Array.from(hybridDemo.querySelectorAll<HTMLElement>('[data-hy-zi]'));
    const apiLinesEl = hybridDemo.querySelector<HTMLElement>('[data-hy-api-lines]');

    const inspTag = hybridDemo.querySelector<HTMLElement>('[data-hy-insp-tag]');
    const inspName = hybridDemo.querySelector<HTMLElement>('[data-hy-insp-name]');
    const inspNote = hybridDemo.querySelector<HTMLElement>('[data-hy-insp-note]');
    const inspCode = hybridDemo.querySelector<HTMLElement>('[data-hy-insp-code]');
    const inspCopyBtn = hybridDemo.querySelector<HTMLButtonElement>('[data-hy-copy-unit]');

    const updateCopyButtonMeta = (
      btn: HTMLButtonElement | null,
      payload: { value: string; name: string },
    ): void => {
      if (!btn) return;
      btn.dataset.copyValue = payload.value;
      btn.dataset.copyName = payload.name;
      if (!btn.classList.contains('copied') && !btn.classList.contains('error')) {
        setCopyButtonIdle(btn);
      }
    };

    const renderHybrid = (): void => {
      const viewMeta = demoViews[view];
      const zones = docZones(scenario, view);
      const ref = apiLines(scenario, view);

      scenarioBtns.forEach((btn) => {
        btn.setAttribute('aria-pressed', String(btn.dataset.hyScenario === scenario));
      });
      viewBtns.forEach((btn) => {
        btn.setAttribute('aria-pressed', String(btn.dataset.hyView === view));
      });

      renderDiffLines(srcEl, hybridSrcLines(scenario, view));
      if (cmdEl) cmdEl.textContent = viewMeta.cmd;
      if (sumEl) sumEl.textContent = viewMeta.sum;
      if (exitEl) exitEl.textContent = viewMeta.exit;

      for (const zone of zones) {
        const container = hybridDemo.querySelector<HTMLElement>(`[data-hy-zone-lines="${zone.id}"]`);
        renderDiffLines(container, zone.lines);
      }
      renderDiffLines(apiLinesEl, ref);

      zoneRows.forEach((row) => {
        const id = row.dataset.hyZoneRow as HybridZoneId;
        row.classList.toggle('on', id === selectedZone);
      });
      zoneBtns.forEach((btn) => {
        const id = btn.dataset.hyZone as HybridZoneId;
        btn.setAttribute('aria-pressed', String(id === selectedZone));
      });
      inlineInsps.forEach((panel) => {
        const id = panel.dataset.hyZi as HybridZoneId;
        panel.hidden = id !== selectedZone;
      });

      const activeMeta =
        selectedZone === 'file'
          ? { tag: 'Generated file', name: 'references/api.md' }
          : zones.find((z) => z.id === selectedZone) ?? { tag: 'Sync', name: 'Retries' };
      const unitInfo = hybridUnits[selectedZone];

      if (inspTag) {
        inspTag.textContent = activeMeta.tag;
        inspTag.classList.toggle('hand', activeMeta.tag === 'Handwritten');
      }
      if (inspName) inspName.textContent = activeMeta.name;
      if (inspNote) inspNote.textContent = unitInfo.note;
      if (inspCode) {
        if (unitInfo.code) {
          inspCode.hidden = false;
          inspCode.textContent = unitInfo.code;
          inspCode.setAttribute('aria-label', `Test for ${activeMeta.name}`);
        } else {
          inspCode.hidden = true;
          inspCode.textContent = '';
        }
      }
      if (inspCopyBtn) {
        if (unitInfo.code) {
          inspCopyBtn.hidden = false;
          updateCopyButtonMeta(inspCopyBtn, { value: unitInfo.code, name: 'Test' });
        } else {
          inspCopyBtn.hidden = true;
        }
      }

      updateCopyButtonMeta(copyABtn, hybridCopyPayload(scenario, view, 'a'));
      updateCopyButtonMeta(copyBBtn, hybridCopyPayload(scenario, view, 'b'));
    };

    scenarioBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.hyScenario as HybridScenario | undefined;
        if (!next) return;
        scenario = next;
        selectedZone = next === 'retries' ? 'retries' : 'api';
        renderHybrid();
      });
    });

    viewBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.hyView as DemoView | undefined;
        if (!next) return;
        view = next;
        renderHybrid();
      });
    });

    resetBtn?.addEventListener('click', () => {
      scenario = 'retries';
      view = 'preview';
      selectedZone = 'retries';
      renderHybrid();
    });

    zoneBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.hyZone as HybridZoneId | undefined;
        if (!next) return;
        selectedZone = next;
        renderHybrid();
      });
    });
  }
}

initHome();
