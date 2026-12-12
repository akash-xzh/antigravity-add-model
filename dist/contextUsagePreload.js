"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/** Independent sandbox-safe preload; deployment appends this module beside the settings preload. */
const electron_1 = require("electron");
window.addEventListener('DOMContentLoaded', () => {
    const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
    const composerSelector = '[data-testid="agent-input-box"], .no-focus-agent-input, ' +
        '[role="combobox"][contenteditable="true"][aria-label="Message input"]';
    const triggerSelector = '[data-testid="model-selector-trigger"], button[aria-label*="Select model" i], ' +
        'button[aria-label*="Choose model" i], button[aria-label*="Switch model" i]';
    const CARD_CATALOG = [
        { id: 'obsidian', name: 'Obsidian Ring', tagline: 'Circular gauge, gradient bar & history bars', swatch: 'linear-gradient(135deg,#35D6A0,#38BDF8)' },
        { id: 'hud', name: 'Cockpit HUD', tagline: '180° semicircular tachometer & LED telemetry', swatch: 'linear-gradient(135deg,#22D3EE,#34D399)' },
        { id: 'prism', name: 'Prism Stacked', tagline: 'Frosted glass stacked segments & wave chart', swatch: 'linear-gradient(135deg,#818CF8,#F59E0B)' },
        { id: 'bento', name: 'Kinetic Bento', tagline: 'Asymmetric tiles & rising liquid fill meter', swatch: 'linear-gradient(135deg,#35D6A0,#A78BFA)' },
        { id: 'precision', name: 'Swiss Precision', tagline: 'Editorial 24-segment ruler & hairline ledger', swatch: 'linear-gradient(135deg,#35D6A0,#F59E0B)' },
    ];
    const validStyle = (value) => value === 'obsidian' || value === 'hud' || value === 'prism' || value === 'bento' || value === 'precision';
    const cardSettings = {
        style: 'obsidian',
        animateOnOpen: true,
        animDurationMs: 1150,
        cardWidth: 364,
        cardScale: 100,
        showHistory: true,
        showSparkline: true,
        showSession: true,
        showCost: true,
        historyBars: 14,
        collapsed: false,
        hidden: false,
        selectorColumns: 1,
        selectorGridStyle: 'clean',
        selectorCellFill: 'tinted',
        selectorDensity: 'normal',
        selectorLongNames: 'autofit',
    };
    const applySelectorLayoutDataset = () => {
        const root = document.documentElement;
        if (!root)
            return;
        root.dataset.agySelectorCols = String(cardSettings.selectorColumns);
        root.dataset.agySelectorStyle = cardSettings.selectorGridStyle;
        root.dataset.agySelectorCellFill = cardSettings.selectorCellFill;
        root.dataset.agySelectorDensity = cardSettings.selectorDensity;
        root.dataset.agySelectorLongNames = cardSettings.selectorLongNames;
    };
    applySelectorLayoutDataset();
    // Persist selector layout changes initiated from the Model Selector header settings panel.
    if (typeof MutationObserver !== 'undefined' && document.documentElement) {
        let lastDirty = document.documentElement.dataset.agySelectorDirty || '';
        const selMo = new MutationObserver(() => {
            const ds = document.documentElement?.dataset;
            if (!ds)
                return;
            const dirty = ds.agySelectorDirty || '';
            if (!dirty || dirty === lastDirty)
                return;
            lastDirty = dirty;
            const c = Number(ds.agySelectorCols);
            const cols = c === 2 || c === 3 ? c : 1;
            const style = ds.agySelectorStyle === 'pill' || ds.agySelectorStyle === 'divider' ? ds.agySelectorStyle : 'clean';
            const cellFill = ds.agySelectorCellFill === 'panel' ? 'panel' : 'tinted';
            const density = ds.agySelectorDensity === 'compact' ? 'compact' : 'normal';
            const longNames = ds.agySelectorLongNames === 'span' || ds.agySelectorLongNames === 'truncate'
                ? ds.agySelectorLongNames
                : 'autofit';
            cardSettings.selectorColumns = cols;
            cardSettings.selectorGridStyle = style;
            cardSettings.selectorCellFill = cellFill;
            cardSettings.selectorDensity = density;
            cardSettings.selectorLongNames = longNames;
            void electron_1.ipcRenderer
                .invoke('storage:save-display-settings', {
                modelSelectorColumns: cols,
                modelSelectorGridStyle: style,
                modelSelectorCellFill: cellFill,
                modelSelectorDensity: density,
                modelSelectorLongNames: longNames,
            })
                .catch(() => { });
        });
        selMo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-agy-selector-dirty'] });
    }
    let settingsLoaded = false;
    let settingsOpen = false;
    let cardCollapsed = false;
    let popoverPinned = false;
    let hideSettingsOnLeave = false;
    let hidePopoverTimer;
    let cacheClockTimer;
    let activeAnimRafs = [];
    let lastCardMarkup = '';
    const syncDisplaySettings = () => {
        void electron_1.ipcRenderer
            .invoke('storage:get-display-settings')
            .then((res) => {
            if (!res || typeof res !== 'object')
                return;
            if (validStyle(res.contextCardStyle))
                cardSettings.style = res.contextCardStyle;
            if (typeof res.contextCardAnimateOnOpen === 'boolean')
                cardSettings.animateOnOpen = res.contextCardAnimateOnOpen;
            if (typeof res.contextCardAnimDurationMs === 'number' && Number.isFinite(res.contextCardAnimDurationMs)) {
                cardSettings.animDurationMs = Math.min(2500, Math.max(250, Math.round(res.contextCardAnimDurationMs)));
            }
            if (typeof res.contextCardWidth === 'number' && Number.isFinite(res.contextCardWidth)) {
                cardSettings.cardWidth = Math.min(440, Math.max(320, Math.round(res.contextCardWidth)));
            }
            if (typeof res.contextCardScale === 'number' && Number.isFinite(res.contextCardScale)) {
                cardSettings.cardScale = Math.min(105, Math.max(65, Math.round(res.contextCardScale)));
            }
            if (typeof res.contextCardShowHistory === 'boolean')
                cardSettings.showHistory = res.contextCardShowHistory;
            if (typeof res.contextCardShowSparkline === 'boolean')
                cardSettings.showSparkline = res.contextCardShowSparkline;
            if (typeof res.contextCardShowSession === 'boolean')
                cardSettings.showSession = res.contextCardShowSession;
            if (typeof res.contextCardShowCost === 'boolean')
                cardSettings.showCost = res.contextCardShowCost;
            if (typeof res.contextCardHistoryBars === 'number' && Number.isFinite(res.contextCardHistoryBars)) {
                cardSettings.historyBars = Math.min(24, Math.max(8, Math.round(res.contextCardHistoryBars)));
            }
            if (typeof res.contextCardCollapsed === 'boolean') {
                cardSettings.collapsed = res.contextCardCollapsed;
                cardCollapsed = res.contextCardCollapsed;
            }
            if (typeof res.contextCardHidden === 'boolean') {
                cardSettings.hidden = res.contextCardHidden;
                for (const st of states.values()) {
                    st.ring.dataset.agyHidden = cardSettings.hidden ? '1' : '0';
                }
            }
            if (res.modelSelectorColumns === 1 || res.modelSelectorColumns === 2 || res.modelSelectorColumns === 3) {
                cardSettings.selectorColumns = res.modelSelectorColumns;
            }
            if (res.modelSelectorGridStyle === 'clean' || res.modelSelectorGridStyle === 'pill' || res.modelSelectorGridStyle === 'divider') {
                cardSettings.selectorGridStyle = res.modelSelectorGridStyle;
            }
            if (res.modelSelectorCellFill === 'tinted' || res.modelSelectorCellFill === 'panel') {
                cardSettings.selectorCellFill = res.modelSelectorCellFill;
            }
            if (res.modelSelectorDensity === 'normal' || res.modelSelectorDensity === 'compact') {
                cardSettings.selectorDensity = res.modelSelectorDensity;
            }
            if (res.modelSelectorLongNames === 'autofit' || res.modelSelectorLongNames === 'span' || res.modelSelectorLongNames === 'truncate') {
                cardSettings.selectorLongNames = res.modelSelectorLongNames;
            }
            applySelectorLayoutDataset();
            settingsLoaded = true;
        })
            .catch(() => { });
    };
    const persistCardSettings = (patch) => {
        Object.assign(cardSettings, patch);
        const payload = {};
        if (patch.style !== undefined)
            payload.contextCardStyle = patch.style;
        if (patch.animateOnOpen !== undefined)
            payload.contextCardAnimateOnOpen = patch.animateOnOpen;
        if (patch.animDurationMs !== undefined)
            payload.contextCardAnimDurationMs = patch.animDurationMs;
        if (patch.cardWidth !== undefined)
            payload.contextCardWidth = patch.cardWidth;
        if (patch.cardScale !== undefined)
            payload.contextCardScale = patch.cardScale;
        if (patch.showHistory !== undefined)
            payload.contextCardShowHistory = patch.showHistory;
        if (patch.showSparkline !== undefined)
            payload.contextCardShowSparkline = patch.showSparkline;
        if (patch.showSession !== undefined)
            payload.contextCardShowSession = patch.showSession;
        if (patch.showCost !== undefined)
            payload.contextCardShowCost = patch.showCost;
        if (patch.historyBars !== undefined)
            payload.contextCardHistoryBars = patch.historyBars;
        if (patch.collapsed !== undefined)
            payload.contextCardCollapsed = patch.collapsed;
        if (patch.hidden !== undefined) {
            payload.contextCardHidden = patch.hidden;
            for (const st of states.values()) {
                st.ring.dataset.agyHidden = patch.hidden ? '1' : '0';
            }
        }
        if (patch.selectorColumns !== undefined)
            payload.modelSelectorColumns = patch.selectorColumns;
        if (patch.selectorGridStyle !== undefined)
            payload.modelSelectorGridStyle = patch.selectorGridStyle;
        if (patch.selectorCellFill !== undefined)
            payload.modelSelectorCellFill = patch.selectorCellFill;
        if (patch.selectorDensity !== undefined)
            payload.modelSelectorDensity = patch.selectorDensity;
        if (patch.selectorLongNames !== undefined)
            payload.modelSelectorLongNames = patch.selectorLongNames;
        applySelectorLayoutDataset();
        void electron_1.ipcRenderer.invoke('storage:save-display-settings', payload).catch(() => { });
    };
    syncDisplaySettings();
    const states = new Map();
    const toolbarParents = new Set();
    const BASE_AND_OBSIDIAN_CSS = '[data-agy-context-toolbar]:has(> [data-agy-context-ring]){display:inline-flex!important;align-items:center;gap:4px;max-width:100%}' +
        '[data-agy-context-toolbar]>[data-testid="model-selector-trigger"]{min-width:0;flex:0 1 auto}' +
        '[data-agy-context-ring]{display:inline-flex;align-items:center;gap:5px;flex:none;height:22px;padding:0 8px 0 5px;border-radius:9999px;border:1px solid var(--border,color-mix(in srgb,currentColor 18%,transparent));background:color-mix(in srgb,currentColor 4%,transparent);color:var(--muted-foreground,inherit);font-size:11px;line-height:1;font-variant-numeric:tabular-nums;cursor:pointer;white-space:nowrap;outline:none;transition:background .12s,border-color .12s,color .12s,box-shadow .2s}' +
        '[data-agy-context-ring]:hover,[data-agy-context-ring]:focus-visible{background:var(--secondary,color-mix(in srgb,currentColor 9%,transparent));border-color:color-mix(in srgb,currentColor 28%,transparent);color:var(--foreground,inherit)}' +
        '[data-agy-context-ring][data-agy-hidden="1"]{opacity:0!important;border-color:transparent!important;background:transparent!important;box-shadow:none!important;min-width:44px}' +
        '[data-agy-context-ring][data-agy-hidden="1"]:hover{opacity:0!important;background:transparent!important;border-color:transparent!important}' +
        '[data-agy-context-ring][data-agy-compacted="1"]{border-color:#34d399;box-shadow:0 0 0 2px rgba(52,211,153,.22)}' +
        '[data-agy-context-ring] svg{flex-shrink:0}' +
        '.agy-compact-toast{position:fixed;right:18px;bottom:18px;z-index:9999999;max-width:300px;padding:10px 13px;border-radius:10px;background:var(--popover,var(--card,#18181b));border:1px solid color-mix(in srgb,#34d399 45%,var(--border,rgba(128,128,128,.25)));box-shadow:0 12px 32px rgba(0,0,0,.45);color:var(--popover-foreground,var(--foreground,#e4e4e7));font:12px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;cursor:pointer;display:flex;flex-direction:column;gap:2px}' +
        '.agy-compact-toast-title{font-weight:600;font-size:12px;color:#34d399;display:flex;align-items:center;gap:6px}' +
        '.agy-compact-toast-sub{font-size:11px;color:var(--muted-foreground,#a1a1aa);font-variant-numeric:tabular-nums}' +
        '.agy-custom-err-detail{margin:4px 0 2px;padding:5px 9px;border-radius:7px;border:1px solid color-mix(in srgb,#f87171 32%,var(--border,rgba(128,128,128,.25)));background:color-mix(in srgb,#f87171 8%,transparent);color:color-mix(in srgb,#fca5a5 85%,var(--foreground,#e4e4e7));font-size:11.5px;line-height:1.4;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;word-break:break-word;max-width:640px}' +
        '.agy-ctx-popover{position:fixed;z-index:9999999;width:360px;max-width:calc(100vw - 16px);border-radius:16px;font:12.5px/1.4 -apple-system,BlinkMacSystemFont,"Inter","Segoe UI",sans-serif;pointer-events:auto;box-sizing:border-box;user-select:none;transform-origin:top left}' +
        '@keyframes agy-ctx-card-in{from{opacity:0;transform:translateY(14px) scale(.97)}to{opacity:1;transform:translateY(0) scale(1)}}' +
        '.agy-ctx-popover[data-animate="true"]{animation:agy-ctx-card-in 240ms cubic-bezier(.16,1,.3,1) both}' +
        '.agy-ctx-popover *{box-sizing:border-box}' +
        /* Obsidian Ring (Card #1 — Reference Design) */
        '.agy-ctx-popover[data-card-style="obsidian"]{background:linear-gradient(180deg,rgba(20,23,35,.97) 0%,rgba(16,18,27,.985) 100%);border:1px solid #272B3A;box-shadow:0 20px 50px rgba(0,0,0,.62),0 0 0 1px rgba(255,255,255,.03) inset,0 1px 0 rgba(255,255,255,.06) inset;backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);color:#F3F5FA;overflow:hidden}' +
        '@keyframes agy-obs-bar-rise{from{transform:scaleY(0);opacity:.2}to{transform:scaleY(1);opacity:1}}' +
        '.agy-ctx-obs-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 14px 11px;border-bottom:1px solid rgba(255,255,255,.06)}' +
        '.agy-ctx-obs-title-wrap{display:flex;align-items:center;gap:8px;min-width:0;flex:1}' +
        '.agy-ctx-obs-model{font-size:14px;font-weight:600;letter-spacing:-.015em;color:#F8FAFC;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
        '.agy-ctx-obs-right{display:flex;align-items:center;gap:6px;flex-shrink:0}' +
        '.agy-ctx-obs-badge{display:inline-flex;align-items:center;gap:5px;padding:2.5px 8px 2.5px 7px;border-radius:999px;font-size:11px;font-weight:600;background:rgba(53,214,160,.12);border:1px solid rgba(53,214,160,.25);color:#4CE2B0}' +
        '.agy-ctx-obs-badge[data-source="estimated"]{background:rgba(245,158,11,.12);border-color:rgba(245,158,11,.28);color:#FBBF24}' +
        '.agy-ctx-obs-badge[data-source="unavailable"]{background:rgba(148,163,184,.12);border-color:rgba(148,163,184,.24);color:#94A3B8}' +
        '.agy-ctx-obs-dot{width:6px;height:6px;border-radius:999px;background:currentColor;box-shadow:0 0 7px currentColor}' +
        '.agy-ctx-obs-icon-btn{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:6px;border:1px solid transparent;background:transparent;color:#8B93A7;cursor:pointer;padding:0;transition:background .15s,color .15s,border-color .15s}' +
        '.agy-ctx-obs-icon-btn:hover{background:rgba(255,255,255,.07);border-color:rgba(255,255,255,.08);color:#F1F5F9}' +
        '.agy-ctx-popover[data-card-style="obsidian"][data-collapsed="true"] .agy-ctx-obs-collapse-btn svg{transform:rotate(-90deg)}' +
        '.agy-ctx-obs-collapse-btn svg{transition:transform .2s ease}' +
        '.agy-ctx-obs-hero{display:grid;grid-template-columns:auto 1px minmax(0,1fr);align-items:center;gap:14px;padding:14px 15px 13px}' +
        '.agy-ctx-obs-ring-wrap{position:relative;width:76px;height:76px;display:flex;align-items:center;justify-content:center;flex-shrink:0}' +
        '.agy-ctx-obs-ring-svg{width:76px;height:76px;transform:rotate(-90deg);overflow:visible}' +
        '.agy-ctx-obs-ring-track{fill:none;stroke:#242938;stroke-width:6.5}' +
        '.agy-ctx-obs-ring-fill{fill:none;stroke-width:6.5;stroke-linecap:round;transition:stroke-dashoffset 520ms cubic-bezier(.22,1,.36,1),stroke .22s ease}' +
        '.agy-ctx-obs-ring-center{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;pointer-events:none}' +
        '.agy-ctx-obs-ring-pct{font-size:13.5px;font-weight:700;letter-spacing:-.025em;line-height:1.1;color:#FFFFFF;font-variant-numeric:tabular-nums}' +
        '.agy-ctx-obs-ring-sub{font-size:9.5px;font-weight:500;color:#8A93A6;margin-top:1px}' +
        '.agy-ctx-obs-vdiv{width:1px;height:56px;background:linear-gradient(180deg,rgba(255,255,255,0) 0%,rgba(255,255,255,.09) 50%,rgba(255,255,255,0) 100%)}' +
        '.agy-ctx-obs-win-col{min-width:0;display:flex;flex-direction:column;gap:6px}' +
        '.agy-ctx-obs-win-label{display:flex;align-items:center;gap:6px;font-size:11.5px;font-weight:500;color:#9AA3B7}' +
        '.agy-ctx-obs-info{display:inline-flex;align-items:center;justify-content:center;width:13px;height:13px;border-radius:999px;border:1px solid rgba(154,163,183,.42);font-size:9px;font-weight:600;color:#9AA3B7;cursor:help}' +
        '.agy-ctx-obs-tokens{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px;font-variant-numeric:tabular-nums;line-height:1.15}' +
        '.agy-ctx-obs-used{font-size:19px;font-weight:700;letter-spacing:-.025em;color:#FFFFFF}' +
        '.agy-ctx-obs-sep{font-size:13px;color:#5E677D;font-weight:500}' +
        '.agy-ctx-obs-max{font-size:13.5px;font-weight:500;color:#B4BCD0}' +
        '.agy-ctx-obs-bar-track{position:relative;height:7px;border-radius:999px;background:#232837;overflow:hidden;margin-top:2px}' +
        '.agy-ctx-obs-bar-fill{height:100%;border-radius:999px;transition:width 520ms cubic-bezier(.22,1,.36,1),background .22s ease,box-shadow .22s ease}' +
        '.agy-ctx-obs-body{padding:0 12px 12px;display:flex;flex-direction:column;gap:8px}' +
        '.agy-ctx-popover[data-card-style="obsidian"][data-collapsed="true"] .agy-ctx-obs-body{display:none}' +
        '.agy-ctx-popover[data-card-style="hud"][data-collapsed="true"] .agy-ctx-hud-head{border-bottom-color:rgba(148,163,184,.1)!important}' +
        '.agy-ctx-popover[data-card-style="hud"][data-collapsed="true"] .agy-ctx-hud-body{display:flex!important}' +
        '.agy-ctx-popover[data-card-style="hud"][data-collapsed="true"] .agy-ctx-hud-grid,.agy-ctx-popover[data-card-style="hud"][data-collapsed="true"] .agy-ctx-hud-history,.agy-ctx-popover[data-card-style="hud"][data-collapsed="true"] .agy-ctx-hud-footer{display:none!important}' +
        '.agy-ctx-popover[data-card-style="prism"][data-collapsed="true"] .agy-ctx-prism-header{border-bottom-color:rgba(255,255,255,.06)!important}' +
        '.agy-ctx-popover[data-card-style="prism"][data-collapsed="true"] .agy-ctx-prism-body{display:block!important}' +
        '.agy-ctx-popover[data-card-style="prism"][data-collapsed="true"] .agy-ctx-prism-pills,.agy-ctx-popover[data-card-style="prism"][data-collapsed="true"] .agy-ctx-prism-wave-section,.agy-ctx-popover[data-card-style="prism"][data-collapsed="true"] .agy-ctx-prism-footer,.agy-ctx-popover[data-card-style="prism"][data-collapsed="true"] .agy-ctx-prism-notice{display:none!important}' +
        '.agy-ctx-popover[data-card-style="bento"][data-collapsed="true"] .agy-ctx-bento-head{margin-bottom:10px!important}' +
        '.agy-ctx-popover[data-card-style="bento"][data-collapsed="true"] .agy-ctx-bento-body{display:flex!important}' +
        '.agy-ctx-popover[data-card-style="bento"][data-collapsed="true"] .agy-ctx-bento-body>:not(.agy-ctx-bento-hero){display:none!important}' +
        '.agy-ctx-obs-sec{background:rgba(255,255,255,.028);border:1px solid rgba(255,255,255,.055);border-radius:12px;padding:8px 11px;display:flex;flex-direction:column;gap:6px}' +
        '.agy-ctx-obs-sec.is-session{background:rgba(7,9,15,.54);border-color:rgba(255,255,255,.045)}' +
        '.agy-ctx-obs-row{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:19px;font-size:12px}' +
        '.agy-ctx-obs-row-l{display:flex;align-items:center;gap:7px;min-width:0;color:#8E97AB}' +
        '.agy-ctx-obs-ico{width:14px;height:14px;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0}' +
        '.agy-ctx-obs-row-v{display:inline-flex;align-items:center;gap:6px;color:#EDF1F8;font-weight:500;font-variant-numeric:tabular-nums;white-space:nowrap;text-align:right}' +
        '.agy-ctx-obs-dim{color:#8B93A7;font-weight:400}' +
        '.agy-ctx-obs-spark{width:42px;height:15px;flex-shrink:0;overflow:visible}' +
        '.agy-ctx-obs-hist{position:relative;padding:22px 3px 1px}' +
        '.agy-ctx-obs-hist-tip{position:absolute;top:0;transform:translateX(-50%);padding:1.5px 6px;border-radius:5px;background:#1C2130;border:1px solid rgba(255,255,255,.14);color:#F1F5F9;font-size:10px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap;pointer-events:none;box-shadow:0 4px 12px rgba(0,0,0,.45);transition:left .14s ease}' +
        '.agy-ctx-obs-hist-tip::after,.agy-ctx-hist-tip::after,.agy-ctx-prism-wave-tip::after{content:"";position:absolute;left:50%;top:100%;transform:translateX(-50%);border:4px solid transparent;border-top-color:#1C2130}' +
        '.agy-ctx-hist-tip{position:absolute;top:-21px;transform:translateX(-50%);padding:2px 7px;border-radius:5px;background:#1C2130;border:1px solid rgba(255,255,255,.16);color:#F1F5F9;font-size:10px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap;pointer-events:none;box-shadow:0 4px 12px rgba(0,0,0,.5);transition:left .12s ease,opacity .12s ease;opacity:0;z-index:6}' +
        '.agy-ctx-hist-tip[data-visible="true"]{opacity:1}' +
        '.agy-ctx-hud-history,.agy-ctx-bento-history,.agy-ctx-prec-hist-bars{position:relative}' +
        '.agy-ctx-hud-led-track{display:flex!important;align-items:flex-end;gap:3px!important;width:100%}' +
        '.agy-ctx-hud-led{position:relative;flex:1 1 0!important;width:auto!important;min-width:0;cursor:pointer}' +
        '.agy-ctx-hud-led::before,.agy-ctx-prec-hist-col::before{content:"";position:absolute;left:-2px;right:-2px;bottom:0;height:28px}' +
        '.agy-ctx-prec-hist-col{cursor:pointer}' +
        '.agy-ctx-bento-cell{cursor:pointer}' +
        '.agy-ctx-hud-foot-item{flex-direction:column!important;align-items:flex-start!important;gap:2px!important;min-width:0;max-width:100%}' +
        '.agy-ctx-hud-foot-v,.agy-ctx-hud-tile-val,.agy-ctx-obs-row-v,.agy-ctx-prism-foot-val,.agy-ctx-prism-pill-val,.agy-ctx-prism-pill-sub,.agy-ctx-bento-mini-val,.agy-ctx-bento-session-val,.agy-ctx-prec-val{min-width:0;max-width:100%;white-space:nowrap}' +
        '.agy-ctx-prism-foot-group{min-width:0}' +
        '.agy-ctx-cache-pill{position:relative;display:inline-flex;align-items:center;gap:4px;font-size:10px;font-weight:600;padding:1.5px 6px;border-radius:999px;cursor:default;white-space:nowrap;line-height:1.25;vertical-align:middle}' +
        '.agy-ctx-cache-pill[data-cache-state="live"]{color:#FB923C;background:rgba(249,115,22,.14);border:1px solid rgba(251,146,60,.34)}' +
        '.agy-ctx-cache-pill[data-cache-state="cold"]{color:#38BDF8;background:rgba(56,189,248,.13);border:1px solid rgba(56,189,248,.32)}' +
        '.agy-ctx-cache-pill svg{width:11px;height:11px;flex-shrink:0}' +
        '.agy-ctx-cache-pill .agy-ctx-cache-tip{display:none}' +
        '.agy-ctx-float-tip{position:fixed;z-index:10000002;max-width:255px;padding:6px 10px;border-radius:7px;background:#1C2130;border:1px solid rgba(255,255,255,.18);color:#F1F5F9;font:500 10.5px/1.35 -apple-system,BlinkMacSystemFont,"Inter","Segoe UI",sans-serif;white-space:normal;text-align:left;pointer-events:none;box-shadow:0 10px 26px rgba(0,0,0,.6);opacity:0;transform:translateY(3px);transition:opacity .13s ease,transform .13s ease}' +
        '.agy-ctx-float-tip[data-visible="true"]{opacity:1;transform:translateY(0)}' +
        '.agy-ctx-float-tip::after{content:"";position:absolute;left:var(--tip-arrow-x,50%);top:100%;transform:translateX(-50%);border:4px solid transparent;border-top-color:#1C2130}' +
        '.agy-ctx-ring-cache-ico{display:inline-flex;align-items:center;flex-shrink:0}' +
        '.agy-ctx-obs-bars{display:flex;align-items:flex-end;justify-content:space-between;gap:3px;height:22px}' +
        '.agy-ctx-obs-bar-col{flex:1;height:100%;display:flex;align-items:flex-end;cursor:pointer}' +
        '.agy-ctx-obs-bar-stick{width:100%;min-height:3px;border-radius:2px;transform-origin:bottom center;transition:filter .15s}' +
        '.agy-ctx-popover[data-card-style="obsidian"][data-animate="true"] .agy-ctx-obs-bar-stick{animation:agy-obs-bar-rise 360ms cubic-bezier(.22,1,.36,1) both;animation-delay:calc(var(--obs-i,0) * 14ms + 60ms)}' +
        '.agy-ctx-obs-bar-col:hover .agy-ctx-obs-bar-stick{filter:brightness(1.22)}' +
        '.agy-ctx-obs-note{font-size:10.5px;color:#8B93A7;padding:0 12px 10px;line-height:1.35}' +
        /* Built-in In-Card Settings Panel */
        '.agy-ctx-popover[data-settings-open="true"]{background:linear-gradient(180deg,rgba(19,22,34,.985) 0%,rgba(14,16,24,.99) 100%)!important;border:1px solid #2A2F42!important;box-shadow:0 20px 52px rgba(0,0,0,.68)!important;color:#F3F5FA!important;padding:0!important;overflow:hidden!important}' +
        '.agy-ctx-set-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:11px 13px 9px;border-bottom:1px solid rgba(255,255,255,.07)}' +
        '.agy-ctx-set-title{font-size:12.5px;font-weight:600;color:#F3F5FA;display:flex;align-items:center;gap:6px;letter-spacing:-.01em}' +
        '.agy-ctx-set-back{border:1px solid rgba(255,255,255,.1);background:transparent;color:#A1A8B8;border-radius:6px;padding:3px 8px;font-size:11px;font-weight:500;cursor:pointer;transition:background .12s,color .12s,border-color .12s}' +
        '.agy-ctx-set-back:hover{background:rgba(255,255,255,.07);color:#F3F5FA;border-color:rgba(255,255,255,.18)}' +
        '.agy-ctx-set-body{padding:11px 13px 12px;display:flex;flex-direction:column;gap:10px}' +
        '.agy-ctx-set-sec{display:flex;flex-direction:column;gap:6px}' +
        '.agy-ctx-set-label{font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:.07em;color:#7C8496}' +
        '.agy-ctx-set-themes{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px}' +
        '.agy-ctx-set-theme{display:flex;align-items:center;gap:7px;width:100%;text-align:left;padding:6px 9px;border-radius:8px;border:1px solid rgba(255,255,255,.08);background:rgba(255,255,255,.02);color:#B8C0D0;cursor:pointer;transition:background .12s,border-color .12s,color .12s;min-width:0}' +
        '.agy-ctx-set-theme:hover{background:rgba(255,255,255,.055);border-color:rgba(255,255,255,.16);color:#F3F5FA}' +
        '.agy-ctx-set-theme[data-selected="true"]{background:rgba(255,255,255,.08);border-color:rgba(255,255,255,.28);color:#F8FAFC}' +
        '.agy-ctx-set-dot{width:7px;height:7px;border-radius:999px;flex-shrink:0}' +
        '.agy-ctx-set-tname{font-size:11.5px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1;min-width:0}' +
        '.agy-ctx-set-theme[data-selected="true"] .agy-ctx-set-tname{font-weight:600}' +
        '.agy-ctx-set-check{font-size:11px;color:#34D399;font-weight:700;flex-shrink:0}' +
        '.agy-ctx-set-group{display:flex;flex-direction:column;border-radius:9px;border:1px solid rgba(255,255,255,.07);background:rgba(255,255,255,.02);overflow:hidden}' +
        '.agy-ctx-set-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px;font-size:12px;color:#CFD6E4;border-bottom:1px solid rgba(255,255,255,.05)}' +
        '.agy-ctx-set-row:last-child{border-bottom:0}' +
        '.agy-ctx-set-toggle{cursor:pointer;user-select:none}' +
        '.agy-ctx-set-toggle:hover{background:rgba(255,255,255,.025)}' +
        '.agy-ctx-sw{position:relative;display:inline-flex;align-items:center;width:30px;height:16px;flex-shrink:0}' +
        '.agy-ctx-sw input{position:absolute;opacity:0;width:0;height:0;margin:0}' +
        '.agy-ctx-sw-track{width:30px;height:16px;border-radius:999px;background:rgba(255,255,255,.14);transition:background .15s ease;position:relative}' +
        '.agy-ctx-sw-track::after{content:"";position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:999px;background:#E2E8F0;transition:transform .15s cubic-bezier(.2,.8,.2,1),background .15s}' +
        '.agy-ctx-sw input:checked+.agy-ctx-sw-track{background:#10B981}' +
        '.agy-ctx-sw input:checked+.agy-ctx-sw-track::after{transform:translateX(14px);background:#fff}' +
        '.agy-ctx-set-foot{display:flex;justify-content:space-between;align-items:center;gap:8px;padding-top:2px}' +
        '.agy-ctx-set-replay{border:1px solid rgba(255,255,255,.12);background:rgba(255,255,255,.04);color:#E2E8F0;border-radius:6px;padding:3px 9px;font-size:11px;font-weight:500;cursor:pointer;transition:background .12s,border-color .12s}' +
        '.agy-ctx-set-replay:hover{background:rgba(255,255,255,.09);border-color:rgba(255,255,255,.22)}' +
        '.agy-ctx-num-slot{display:inline-grid;vertical-align:baseline;align-items:baseline}' +
        '.agy-ctx-num-slot::before{content:attr(data-count-final);grid-area:1/1;visibility:hidden;pointer-events:none;white-space:nowrap}' +
        '.agy-ctx-num-live{grid-area:1/1;text-align:right;white-space:nowrap}' +
        '.agy-ctx-set-range-row{display:flex;flex-direction:column;gap:4px;padding:7px 10px;font-size:11.5px;color:#CFD6E4;border-bottom:1px solid rgba(255,255,255,.05)}' +
        '.agy-ctx-set-range-row:last-child{border-bottom:0}' +
        '.agy-ctx-set-range-head{display:flex;justify-content:space-between;align-items:center}' +
        '.agy-ctx-set-range-val{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:#94A3B8}' +
        '.agy-ctx-set-range{width:100%;height:4px;accent-color:#10B981;cursor:pointer;margin:2px 0 0}' +
        '.agy-ctx-set-width-pills{display:inline-flex;gap:3px;padding:2px;border-radius:7px;background:rgba(0,0,0,.22);border:1px solid rgba(255,255,255,.06)}' +
        '.agy-ctx-set-width-pill{border:0;background:transparent;color:#8E97AB;border-radius:5px;padding:2px 8px;font-size:11px;font-weight:500;cursor:pointer;transition:background .12s,color .12s}' +
        '.agy-ctx-set-width-pill:hover{color:#E2E8F0}' +
        '.agy-ctx-set-width-pill[data-selected="true"]{background:rgba(255,255,255,.12);color:#F8FAFC;font-weight:600}';
    const SUBAGENT_THEMES_CSS = ".agy-ctx-popover[data-card-style=\"hud\"]{--hud-bg:#0B0F17;--hud-surface:rgba(15,23,38,.78);--hud-surface-hi:rgba(21,32,52,.88);--hud-ink:#F1F5F9;--hud-muted:#7C8EA6;--hud-dim:#56677F;--hud-accent:#22D3EE;--hud-accent-2:#34D399;--hud-glow:rgba(34,211,238,.55);--hud-glow-bg:rgba(34,211,238,.12);--hud-border:rgba(34,211,238,.25);--hud-tile-border:rgba(34,211,238,.12);--hud-arc-stroke:url(#agy-hud-grad-low);--hud-font:-apple-system,BlinkMacSystemFont,\"Segoe UI\",Inter,system-ui,sans-serif;--hud-mono:\"JetBrains Mono\",\"Cascadia Mono\",\"SF Mono\",Consolas,ui-monospace,monospace;position:fixed;z-index:9999999;box-sizing:border-box;width:364px;max-width:calc(100vw - 16px);padding:0;border-radius:14px;overflow:hidden;pointer-events:auto;color:var(--hud-ink);font:12px/1.4 var(--hud-font);background-color:var(--hud-bg);background-image:radial-gradient(250px 135px at 50% 56px,var(--hud-glow-bg),transparent 72%),linear-gradient(rgba(34,211,238,.042) 1px,transparent 1px),linear-gradient(90deg,rgba(34,211,238,.042) 1px,transparent 1px);background-size:100% 100%,14px 14px,14px 14px;border:1px solid var(--hud-border);box-shadow:0 20px 48px rgba(2,6,14,.84),0 0 0 1px rgba(9,13,22,.92),inset 0 1px 0 rgba(165,243,252,.15);-webkit-font-smoothing:antialiased}.agy-ctx-popover[data-card-style=\"hud\"] *,.agy-ctx-popover[data-card-style=\"hud\"] *::before,.agy-ctx-popover[data-card-style=\"hud\"] *::after{box-sizing:border-box}.agy-ctx-popover[data-card-style=\"hud\"]::before{content:\"\";position:absolute;top:0;left:18%;right:18%;height:1px;background:linear-gradient(90deg,transparent,var(--hud-accent),var(--hud-accent-2),transparent);opacity:.75;pointer-events:none;z-index:2}.agy-ctx-popover[data-card-style=\"hud\"][data-usage-level=\"warn\"]{--hud-accent:#F59E0B;--hud-accent-2:#FBBF24;--hud-glow:rgba(245,158,11,.54);--hud-glow-bg:rgba(245,158,11,.13);--hud-border:rgba(245,158,11,.34);--hud-tile-border:rgba(245,158,11,.16);--hud-arc-stroke:url(#agy-hud-grad-warn)}.agy-ctx-popover[data-card-style=\"hud\"][data-usage-level=\"crit\"]{--hud-accent:#F87171;--hud-accent-2:#FB7185;--hud-glow:rgba(248,113,113,.6);--hud-glow-bg:rgba(248,113,113,.14);--hud-border:rgba(248,113,113,.4);--hud-tile-border:rgba(248,113,113,.19);--hud-arc-stroke:url(#agy-hud-grad-crit)}.agy-ctx-hud-shell{position:relative;display:flex;flex-direction:column}.agy-ctx-hud-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 12px 8px;border-bottom:1px solid rgba(148,163,184,.1);background:linear-gradient(180deg,rgba(15,23,42,.72),rgba(11,15,23,.24))}.agy-ctx-popover[data-card-style=\"hud\"][data-collapsed=\"true\"] .agy-ctx-hud-head{border-bottom-color:transparent}.agy-ctx-hud-title-wrap{display:flex;align-items:center;gap:7px;min-width:0;flex:1}.agy-ctx-hud-beacon{width:6px;height:6px;border-radius:50%;flex:none;background:var(--hud-accent-2);box-shadow:0 0 8px var(--hud-accent-2);animation:agy-hud-beacon-pulse 2.4s ease-in-out infinite}.agy-ctx-hud-model{font-size:12px;font-weight:600;letter-spacing:-.01em;color:var(--hud-ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}.agy-ctx-hud-controls{display:flex;align-items:center;gap:5px;flex:none}.agy-ctx-hud-badge{display:inline-flex;align-items:center;height:19px;padding:0 6px;border-radius:4px;font:600 9.5px/1 var(--hud-mono);letter-spacing:.06em;text-transform:uppercase;color:#34D399;background:rgba(52,211,153,.11);border:1px solid rgba(52,211,153,.3)}.agy-ctx-hud-badge[data-source=\"estimated\"]{color:#FBBF24;background:rgba(245,158,11,.1);border-color:rgba(245,158,11,.28)}.agy-ctx-hud-badge[data-source=\"unavailable\"]{color:var(--hud-muted);background:rgba(148,163,184,.08);border-color:rgba(148,163,184,.2)}.agy-ctx-hud-icon-btn,.agy-ctx-popover[data-card-style=\"hud\"] .agy-ctx-gear-btn{display:inline-flex;align-items:center;justify-content:center;width:23px;height:23px;padding:0;border-radius:6px;border:1px solid rgba(148,163,184,.16);background:rgba(15,23,42,.65);color:#94A3B8;cursor:pointer;outline:none;transition:color .14s ease,border-color .14s ease,background .14s ease,transform .14s ease}.agy-ctx-hud-icon-btn:hover,.agy-ctx-popover[data-card-style=\"hud\"] .agy-ctx-gear-btn:hover{color:var(--hud-accent);border-color:rgba(34,211,238,.38);background:rgba(34,211,238,.1)}.agy-ctx-hud-icon-btn:focus-visible,.agy-ctx-popover[data-card-style=\"hud\"] .agy-ctx-gear-btn:focus-visible{color:var(--hud-accent);border-color:var(--hud-accent);box-shadow:0 0 0 2px rgba(34,211,238,.25)}.agy-ctx-hud-icon-btn:active,.agy-ctx-popover[data-card-style=\"hud\"] .agy-ctx-gear-btn:active{transform:scale(.94)}.agy-ctx-hud-icon-btn svg{width:13px;height:13px;display:block;transition:transform .2s cubic-bezier(.22,1,.36,1)}.agy-ctx-popover[data-card-style=\"hud\"][data-collapsed=\"true\"] .agy-ctx-hud-collapse-btn svg{transform:rotate(180deg)}.agy-ctx-hud-body{display:flex;flex-direction:column}.agy-ctx-popover[data-card-style=\"hud\"][data-collapsed=\"true\"] .agy-ctx-hud-body{display:none}.agy-ctx-hud-hero{position:relative;display:flex;flex-direction:column;align-items:center;padding:10px 14px 9px}.agy-ctx-hud-hero::before,.agy-ctx-hud-hero::after{content:\"\";position:absolute;top:10px;width:8px;height:8px;border-top:1px solid rgba(34,211,238,.28);pointer-events:none}.agy-ctx-hud-hero::before{left:12px;border-left:1px solid rgba(34,211,238,.28)}.agy-ctx-hud-hero::after{right:12px;border-right:1px solid rgba(34,211,238,.28)}.agy-ctx-hud-gauge-wrap{position:relative;width:204px;height:117px;display:flex;align-items:center;justify-content:center}.agy-ctx-hud-gauge-svg{width:204px;height:117px;display:block;overflow:visible}.agy-ctx-hud-tick{stroke:rgba(148,163,184,.24);stroke-width:.9;stroke-linecap:round}.agy-ctx-hud-tick-major{stroke:rgba(148,163,184,.54);stroke-width:1.35}.agy-ctx-hud-inner-ring{fill:none;stroke:rgba(148,163,184,.16);stroke-width:.85;stroke-dasharray:1.4 4.2}.agy-ctx-hud-horizon{stroke:rgba(148,163,184,.1);stroke-width:.75}.agy-ctx-hud-scale-num{fill:rgba(148,163,184,.44);font:500 5.8px/1 var(--hud-mono);text-anchor:middle}.agy-ctx-hud-arc-track{fill:none;stroke:rgba(148,163,184,.14);stroke-width:6.5;stroke-linecap:round}.agy-ctx-hud-arc-fill{fill:none;stroke:var(--hud-arc-stroke);stroke-width:6.5;stroke-linecap:round;stroke-dasharray:188.5;stroke-dashoffset:var(--hud-target-offset,calc(188.5 * (1 - var(--hud-pct,0) / 100)));filter:drop-shadow(0 0 5px var(--hud-glow));transition:stroke-dashoffset 520ms cubic-bezier(.22,1,.36,1),stroke 220ms ease}.agy-ctx-hud-thresh{transform-box:view-box;transform-origin:80px 78px;transform:rotate(calc(var(--hud-compact-pct,80) * 1.8deg));transition:transform 260ms ease}.agy-ctx-hud-thresh-bug{fill:#F59E0B;opacity:.85;filter:drop-shadow(0 0 3px rgba(245,158,11,.5))}.agy-ctx-hud-needle{transform-box:view-box;transform-origin:80px 78px;transform:rotate(var(--hud-target-deg,calc(var(--hud-pct,0) * 1.8deg)));transition:transform 520ms cubic-bezier(.22,1,.36,1)}.agy-ctx-hud-needle-halo{fill:var(--hud-accent);opacity:.34}.agy-ctx-hud-needle-fin{stroke:#E0F2FE;stroke-width:1.7;stroke-linecap:round;filter:drop-shadow(0 0 3px var(--hud-glow))}.agy-ctx-hud-needle-dot{fill:#F8FAFC;stroke:var(--hud-accent);stroke-width:1.6;filter:drop-shadow(0 0 4px var(--hud-glow))}.agy-ctx-hud-gauge-center{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;pointer-events:none;line-height:1}.agy-ctx-hud-pct-row{display:flex;align-items:baseline;gap:1px;font-family:var(--hud-mono);font-variant-numeric:tabular-nums}.agy-ctx-hud-pct-num{font-size:24px;font-weight:700;letter-spacing:-.04em;color:#F8FAFC;text-shadow:0 0 18px var(--hud-glow-bg)}.agy-ctx-hud-pct-unit{font-size:12px;font-weight:600;color:var(--hud-accent)}.agy-ctx-hud-pct-label{margin-top:3px;font:600 8.5px/1 var(--hud-mono);letter-spacing:.18em;text-transform:uppercase;color:var(--hud-accent);opacity:.9}.agy-ctx-hud-tokens{display:inline-flex;align-items:center;gap:5px;margin-top:1px;padding:3px 10px;border-radius:999px;background:rgba(13,20,33,.82);border:1px solid rgba(148,163,184,.14);font:500 10.5px/1.2 var(--hud-mono);font-variant-numeric:tabular-nums}.agy-ctx-hud-tokens-used{color:#E2E8F0;font-weight:600}.agy-ctx-hud-tokens-sep{color:var(--hud-dim)}.agy-ctx-hud-tokens-max{color:var(--hud-muted)}.agy-ctx-hud-tokens-tag{margin-left:2px;font-size:8.5px;letter-spacing:.08em;color:var(--hud-dim);text-transform:uppercase}.agy-ctx-hud-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 8px;padding:2px 12px 10px}.agy-ctx-hud-col-head{display:flex;align-items:center;gap:5px;font:600 9px/1 var(--hud-mono);letter-spacing:.11em;text-transform:uppercase;color:var(--hud-muted);padding:0 2px 1px}.agy-ctx-hud-col-head::before{content:\"\";width:2px;height:8px;border-radius:1px;background:#22D3EE;box-shadow:0 0 6px rgba(34,211,238,.55)}.agy-ctx-hud-col-head-perf::before{background:#34D399;box-shadow:0 0 6px rgba(52,211,153,.55)}.agy-ctx-hud-tile{position:relative;display:flex;flex-direction:column;justify-content:center;gap:3px;min-width:0;padding:7px 9px;border-radius:8px;background:var(--hud-surface);border:1px solid var(--hud-tile-border);box-shadow:inset 0 1px 0 rgba(255,255,255,.03);overflow:hidden;transition:border-color .16s ease,background .16s ease}.agy-ctx-hud-tile:hover{background:var(--hud-surface-hi);border-color:rgba(34,211,238,.28)}.agy-ctx-hud-tile-accent{border-color:var(--hud-border);background:linear-gradient(135deg,rgba(15,24,40,.9),rgba(13,20,33,.76))}.agy-ctx-hud-tile-label{font:500 9.5px/1.15 var(--hud-font);letter-spacing:.02em;color:var(--hud-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.agy-ctx-hud-tile-val{font:600 11.5px/1.25 var(--hud-mono);font-variant-numeric:tabular-nums;color:#EDF2F7;overflow-wrap:anywhere}.agy-ctx-hud-tile-accent .agy-ctx-hud-tile-val{color:var(--hud-accent)}.agy-ctx-hud-val-pair{display:inline-flex;align-items:baseline;flex-wrap:wrap;gap:4px}.agy-ctx-hud-val-sep{color:var(--hud-dim);font-weight:400}.agy-ctx-hud-val-sub{color:var(--hud-muted);font-weight:500;font-size:10.5px}.agy-ctx-hud-mini-track{position:absolute;left:0;right:0;bottom:0;height:2px;background:rgba(148,163,184,.1)}.agy-ctx-hud-mini-fill{height:100%;width:var(--hud-compact-bar,min(100%,calc(var(--hud-pct,0) / var(--hud-compact-pct,80) * 100%)));background:linear-gradient(90deg,var(--hud-accent),var(--hud-accent-2));box-shadow:0 0 6px var(--hud-glow);transition:width 520ms cubic-bezier(.22,1,.36,1)}.agy-ctx-hud-history{padding:0 12px 10px}.agy-ctx-hud-hist-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:5px}.agy-ctx-hud-hist-title{display:inline-flex;align-items:center;gap:5px;font:600 9px/1 var(--hud-mono);letter-spacing:.11em;text-transform:uppercase;color:var(--hud-muted)}.agy-ctx-hud-hist-title::before{content:\"\";width:4px;height:4px;border-radius:1px;background:var(--hud-accent);box-shadow:0 0 5px var(--hud-glow)}.agy-ctx-hud-hist-sub{font:500 9px/1 var(--hud-mono);color:var(--hud-dim);letter-spacing:.04em}.agy-ctx-hud-led-track{position:relative;height:34px;padding:5px 6px 4px;border-radius:8px;background:rgba(5,8,15,.9);border:1px solid rgba(34,211,238,.14);box-shadow:inset 0 2px 6px rgba(0,0,0,.68);display:grid;grid-template-columns:repeat(24,minmax(0,1fr));grid-template-rows:100%;gap:3px;align-items:end}.agy-ctx-hud-led-track::before{content:\"\";position:absolute;z-index:0;left:6px;right:6px;bottom:calc(4px + 18.4px);border-top:1px dashed rgba(245,158,11,.22);pointer-events:none}.agy-ctx-hud-led{position:relative;z-index:1;display:block;width:100%;height:max(4px,var(--led-h,12%));min-height:4px;max-height:100%;border-radius:2px;opacity:var(--led-alpha,1);transform-origin:bottom center;background-image:repeating-linear-gradient(to top,transparent 0 2px,rgba(7,11,19,.42) 2px 3px),linear-gradient(180deg,#22D3EE 0%,#34D399 100%);box-shadow:0 0 6px rgba(34,211,238,.32);transition:filter .14s ease,height .26s cubic-bezier(.22,1,.36,1)}.agy-ctx-hud-led[data-level=\"warn\"]{background-image:repeating-linear-gradient(to top,transparent 0 2px,rgba(7,11,19,.42) 2px 3px),linear-gradient(180deg,#FCD34D 0%,#F59E0B 100%);box-shadow:0 0 6px rgba(245,158,11,.42)}.agy-ctx-hud-led[data-level=\"crit\"]{background-image:repeating-linear-gradient(to top,transparent 0 2px,rgba(7,11,19,.42) 2px 3px),linear-gradient(180deg,#FDA4AF 0%,#F87171 100%);box-shadow:0 0 7px rgba(248,113,113,.5)}.agy-ctx-hud-led[data-level=\"empty\"]{height:3px;min-height:3px;background:rgba(148,163,184,.14);box-shadow:none;opacity:.65}.agy-ctx-hud-led[data-current=\"true\"]{box-shadow:0 0 9px var(--hud-glow),inset 0 1px 0 rgba(255,255,255,.75)}.agy-ctx-hud-led:not([data-level=\"empty\"]):hover{filter:brightness(1.38)}.agy-ctx-hud-footer{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 12px;background:rgba(6,10,18,.88);border-top:1px solid rgba(148,163,184,.1);font:500 10px/1.2 var(--hud-mono);font-variant-numeric:tabular-nums}.agy-ctx-hud-foot-item{display:inline-flex;align-items:center;gap:5px;min-width:0}.agy-ctx-hud-foot-k{font-size:8.5px;letter-spacing:.06em;text-transform:uppercase;color:var(--hud-dim);flex:none}.agy-ctx-hud-foot-v{color:#CBD5E1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.agy-ctx-hud-foot-sep{width:1px;height:11px;background:rgba(148,163,184,.16);flex:none}@keyframes agy-hud-beacon-pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.45;transform:scale(.82)}}@keyframes agy-hud-card-in{from{opacity:0;transform:translateY(4px) scale(.985)}to{opacity:1;transform:translateY(0) scale(1)}}@keyframes agy-hud-arc-sweep{from{stroke-dashoffset:188.5}to{stroke-dashoffset:var(--hud-target-offset,calc(188.5 * (1 - var(--hud-pct,0) / 100)))}}@keyframes agy-hud-needle-sweep{0%{transform:rotate(0deg);opacity:.35}14%{opacity:1}100%{transform:rotate(var(--hud-target-deg,calc(var(--hud-pct,0) * 1.8deg)));opacity:1}}@keyframes agy-hud-bar-sweep{from{width:0%}to{width:var(--hud-compact-bar,min(100%,calc(var(--hud-pct,0) / var(--hud-compact-pct,80) * 100%)))}}@keyframes agy-hud-tile-up{from{opacity:0;transform:translateY(7px)}to{opacity:1;transform:translateY(0)}}@keyframes agy-hud-led-wave{0%{transform:scaleY(.12);opacity:.08;filter:brightness(.6)}65%{transform:scaleY(1.06);opacity:1;filter:brightness(1.55)}100%{transform:scaleY(1);opacity:var(--led-alpha,1);filter:brightness(1)}}@keyframes agy-hud-fade-in{from{opacity:0}to{opacity:1}}.agy-ctx-popover[data-card-style=\"hud\"][data-animate=\"true\"],.agy-ctx-popover[data-card-style=\"hud\"].agy-ctx-hud-animate{animation:agy-hud-card-in 190ms cubic-bezier(.22,1,.36,1) backwards}.agy-ctx-popover[data-card-style=\"hud\"][data-animate=\"true\"] .agy-ctx-hud-arc-fill,.agy-ctx-popover[data-card-style=\"hud\"].agy-ctx-hud-animate .agy-ctx-hud-arc-fill{animation:agy-hud-arc-sweep 520ms cubic-bezier(.22,1,.36,1) 40ms backwards}.agy-ctx-popover[data-card-style=\"hud\"][data-animate=\"true\"] .agy-ctx-hud-needle,.agy-ctx-popover[data-card-style=\"hud\"].agy-ctx-hud-animate .agy-ctx-hud-needle{animation:agy-hud-needle-sweep 520ms cubic-bezier(.22,1,.36,1) 40ms backwards}.agy-ctx-popover[data-card-style=\"hud\"][data-animate=\"true\"] .agy-ctx-hud-mini-fill,.agy-ctx-popover[data-card-style=\"hud\"].agy-ctx-hud-animate .agy-ctx-hud-mini-fill{animation:agy-hud-bar-sweep 520ms cubic-bezier(.22,1,.36,1) 120ms backwards}.agy-ctx-popover[data-card-style=\"hud\"][data-animate=\"true\"] .agy-ctx-hud-tile,.agy-ctx-popover[data-card-style=\"hud\"].agy-ctx-hud-animate .agy-ctx-hud-tile{animation:agy-hud-tile-up 300ms cubic-bezier(.22,1,.36,1) calc(80ms + var(--hud-i,0) * 40ms) backwards}.agy-ctx-popover[data-card-style=\"hud\"][data-animate=\"true\"] .agy-ctx-hud-led:not([data-level=\"empty\"]),.agy-ctx-popover[data-card-style=\"hud\"].agy-ctx-hud-animate .agy-ctx-hud-led:not([data-level=\"empty\"]){animation:agy-hud-led-wave 280ms cubic-bezier(.22,1,.36,1) calc(140ms + var(--led-i,0) * 18ms) backwards}.agy-ctx-popover[data-card-style=\"hud\"][data-animate=\"true\"] .agy-ctx-hud-footer,.agy-ctx-popover[data-card-style=\"hud\"].agy-ctx-hud-animate .agy-ctx-hud-footer{animation:agy-hud-fade-in 260ms ease 300ms backwards}@media (prefers-reduced-motion:reduce){.agy-ctx-popover[data-card-style=\"hud\"],.agy-ctx-popover[data-card-style=\"hud\"] *{animation:none!important;transition:none!important}}.agy-ctx-popover[data-card-style=\"prism\"]{--agy-prism-bg:#111319;--agy-prism-accent:#34d399;--agy-prism-chat:#818cf8;--agy-prism-overhead:#f59e0b;--agy-prism-text:#f8fafc;--agy-prism-text-soft:#cbd5e1;--agy-prism-muted:#8b95a8;--agy-prism-dim:#6f7b91;width:364px;min-width:348px;max-width:380px;padding:0;border-radius:16px;overflow:hidden;pointer-events:auto;box-sizing:border-box;color:var(--agy-prism-text);font:12px/1.4 -apple-system,BlinkMacSystemFont,\"SF Pro Text\",\"Inter\",\"Segoe UI\",system-ui,sans-serif;-webkit-font-smoothing:antialiased;background:radial-gradient(125% 70% at 50% -18%,rgba(129,140,248,.13) 0%,rgba(129,140,248,.03) 44%,transparent 72%),linear-gradient(180deg,rgba(23,26,36,.96) 0%,rgba(17,19,25,.97) 52%,rgba(13,15,20,.985) 100%);backdrop-filter:blur(22px) saturate(165%);-webkit-backdrop-filter:blur(22px) saturate(165%);border:1px solid rgba(255,255,255,.09);box-shadow:inset 0 1px 0 rgba(255,255,255,.15),inset 0 -1px 0 rgba(0,0,0,.38),0 24px 56px -12px rgba(0,0,0,.68),0 6px 20px -4px rgba(0,0,0,.44)}.agy-ctx-popover[data-card-style=\"prism\"] *,.agy-ctx-popover[data-card-style=\"prism\"] *::before,.agy-ctx-popover[data-card-style=\"prism\"] *::after{box-sizing:border-box}.agy-ctx-popover[data-card-style=\"prism\"]::before{content:\"\";position:absolute;top:0;left:14%;right:14%;height:1px;pointer-events:none;z-index:2;background:linear-gradient(90deg,transparent 0%,rgba(129,140,248,.58) 34%,rgba(245,158,11,.46) 66%,transparent 100%)}.agy-ctx-popover[data-card-style=\"prism\"][data-animate=\"true\"]{animation:agy-prism-card-in 240ms cubic-bezier(.22,1,.36,1) backwards}.agy-ctx-popover[data-card-style=\"prism\"][data-collapsed=\"true\"] .agy-ctx-prism-body{display:none}.agy-ctx-popover[data-card-style=\"prism\"][data-collapsed=\"true\"] .agy-ctx-prism-header{border-bottom-color:transparent}.agy-ctx-popover[data-card-style=\"prism\"][data-collapsed=\"true\"] .agy-ctx-prism-collapse-btn svg{transform:rotate(180deg)}.agy-ctx-prism-header{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:11px 13px 10px 14px;border-bottom:1px solid rgba(255,255,255,.06)}.agy-ctx-prism-head-left{display:flex;align-items:center;gap:7px;min-width:0;flex:1}.agy-ctx-prism-model{font-size:12.5px;font-weight:600;letter-spacing:-.012em;color:#f1f5f9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}.agy-ctx-prism-badge{display:inline-flex;align-items:center;gap:5px;flex-shrink:0;height:19px;padding:0 7px;border-radius:999px;font-size:10px;font-weight:600;letter-spacing:.02em;line-height:1;background:rgba(52,211,153,.11);border:1px solid rgba(52,211,153,.24);color:#6ee7b7}.agy-ctx-prism-badge-dot{width:5px;height:5px;border-radius:999px;background:#34d399;box-shadow:0 0 6px rgba(52,211,153,.9);animation:agy-prism-badge-pulse 2.4s ease-in-out infinite}.agy-ctx-prism-badge[data-source=\"estimated\"]{background:rgba(251,191,36,.11);border-color:rgba(251,191,36,.24);color:#fcd34d}.agy-ctx-prism-badge[data-source=\"estimated\"] .agy-ctx-prism-badge-dot{background:#fbbf24;box-shadow:0 0 6px rgba(251,191,36,.85);animation:none}.agy-ctx-prism-badge[data-source=\"unavailable\"]{background:rgba(148,163,184,.1);border-color:rgba(148,163,184,.2);color:#94a3b8}.agy-ctx-prism-badge[data-source=\"unavailable\"] .agy-ctx-prism-badge-dot{background:#94a3b8;box-shadow:none;animation:none}.agy-ctx-prism-head-actions{display:flex;align-items:center;gap:3px;flex-shrink:0}.agy-ctx-prism-icon-btn,.agy-ctx-popover[data-card-style=\"prism\"] .agy-ctx-gear-btn{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border-radius:7px;border:1px solid transparent;background:transparent;color:#828da3;cursor:pointer;outline:none;transition:background 140ms ease,border-color 140ms ease,color 140ms ease,transform 120ms ease}.agy-ctx-prism-icon-btn:hover,.agy-ctx-popover[data-card-style=\"prism\"] .agy-ctx-gear-btn:hover{background:rgba(255,255,255,.075);border-color:rgba(255,255,255,.1);color:#f1f5f9}.agy-ctx-prism-icon-btn:active,.agy-ctx-popover[data-card-style=\"prism\"] .agy-ctx-gear-btn:active{transform:scale(.93)}.agy-ctx-prism-icon-btn:focus-visible,.agy-ctx-popover[data-card-style=\"prism\"] .agy-ctx-gear-btn:focus-visible{box-shadow:0 0 0 2px rgba(129,140,248,.55);color:#f8fafc}.agy-ctx-prism-icon-btn svg{width:13px;height:13px;display:block;transition:transform 200ms cubic-bezier(.22,1,.36,1)}.agy-ctx-popover[data-card-style=\"prism\"] .agy-ctx-gear-btn:hover svg{transform:rotate(32deg)}.agy-ctx-prism-hero{padding:13px 14px 12px 14px}.agy-ctx-prism-hero-top{display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin-bottom:10px}.agy-ctx-prism-tokens{display:flex;align-items:baseline;gap:4px;min-width:0;font-variant-numeric:tabular-nums}.agy-ctx-prism-used{font-size:21px;font-weight:650;letter-spacing:-.03em;line-height:1.05;color:#f8fafc}.agy-ctx-prism-sep{font-size:12px;color:#475569;font-weight:500;padding:0 1px}.agy-ctx-prism-max{font-size:12px;font-weight:500;color:#78849a;white-space:nowrap}.agy-ctx-prism-pct-badge{display:inline-flex;align-items:baseline;gap:1px;flex-shrink:0;padding:3px 8px;border-radius:8px;font-size:12.5px;font-weight:700;letter-spacing:-.015em;font-variant-numeric:tabular-nums;color:var(--agy-prism-accent);background:color-mix(in srgb,var(--agy-prism-accent) 13%,transparent);border:1px solid color-mix(in srgb,var(--agy-prism-accent) 28%,transparent);box-shadow:0 0 14px -4px color-mix(in srgb,var(--agy-prism-accent) 45%,transparent)}.agy-ctx-prism-pct-badge[data-level=\"warn\"]{--agy-prism-accent:#fbbf24}.agy-ctx-prism-pct-badge[data-level=\"danger\"]{--agy-prism-accent:#f87171}.agy-ctx-prism-pct-unit{font-size:10.5px;font-weight:600;opacity:.85}.agy-ctx-prism-bar-wrap{position:relative;padding:4px 0;margin-bottom:10px}.agy-ctx-prism-bar-track{position:relative;height:10px;border-radius:999px;display:flex;align-items:stretch;overflow:hidden;background:linear-gradient(180deg,rgba(255,255,255,.035) 0%,rgba(255,255,255,.055) 100%);box-shadow:inset 0 1px 2px rgba(0,0,0,.65),inset 0 0 0 1px rgba(255,255,255,.06)}.agy-ctx-popover[data-card-style=\"prism\"][data-animate=\"true\"] .agy-ctx-prism-bar-track::after{content:\"\";position:absolute;inset:0;pointer-events:none;background:linear-gradient(105deg,transparent 20%,rgba(255,255,255,.26) 50%,transparent 80%);transform:translateX(-110%);animation:agy-prism-glint 680ms cubic-bezier(.22,1,.36,1) 240ms 1 both}.agy-ctx-prism-seg{position:relative;height:100%;min-width:0;max-width:100%;flex:0 1 auto;transition:width 520ms cubic-bezier(.22,1,.36,1),filter 140ms ease}.agy-ctx-prism-seg:hover{filter:brightness(1.14)}.agy-ctx-prism-seg[data-empty=\"true\"],.agy-ctx-prism-seg[data-target-width=\"0%\"],.agy-ctx-prism-seg[data-target-width=\"0.0%\"]{display:none}.agy-ctx-prism-seg-chat{border-radius:999px 2px 2px 999px;background:linear-gradient(90deg,#6366f1 0%,#818cf8 62%,#a5b4fc 100%);box-shadow:0 0 12px rgba(129,140,248,.52),inset 0 1px 0 rgba(255,255,255,.36)}.agy-ctx-prism-seg-chat:has(+ .agy-ctx-prism-seg-overhead[data-empty=\"true\"]),.agy-ctx-prism-seg-chat:has(+ .agy-ctx-prism-seg-overhead[data-target-width=\"0%\"]),.agy-ctx-prism-seg-chat:has(+ .agy-ctx-prism-seg-overhead[data-target-width=\"0.0%\"]){border-radius:999px}.agy-ctx-prism-seg-overhead{margin-left:2px;border-radius:2px 999px 999px 2px;background:linear-gradient(90deg,#d97706 0%,#f59e0b 62%,#fcd34d 100%);box-shadow:0 0 12px rgba(245,158,11,.46),inset 0 1px 0 rgba(255,255,255,.36);transition:width 520ms cubic-bezier(.22,1,.36,1) 65ms,filter 140ms ease}.agy-ctx-prism-seg-chat[data-empty=\"true\"] + .agy-ctx-prism-seg-overhead,.agy-ctx-prism-seg-chat[data-target-width=\"0%\"] + .agy-ctx-prism-seg-overhead,.agy-ctx-prism-seg-chat[data-target-width=\"0.0%\"] + .agy-ctx-prism-seg-overhead{margin-left:0;border-radius:999px}.agy-ctx-prism-seg-free{flex:1 1 auto;min-width:0;background:transparent}.agy-ctx-prism-tick{position:absolute;top:1px;width:2px;height:16px;transform:translateX(-50%);border-radius:999px;background:rgba(248,250,252,.92);box-shadow:0 0 8px rgba(248,250,252,.65),0 0 2px rgba(0,0,0,.95);z-index:3;cursor:help;transition:background 150ms ease,box-shadow 150ms ease}.agy-ctx-prism-tick::before{content:\"\";position:absolute;top:-2px;left:50%;width:5px;height:5px;transform:translateX(-50%) rotate(45deg);border-radius:1px;background:#f8fafc;box-shadow:0 0 6px rgba(248,250,252,.7)}.agy-ctx-prism-tick[data-reached=\"true\"]{background:#f87171;box-shadow:0 0 10px rgba(248,113,113,.85),0 0 2px rgba(0,0,0,.95)}.agy-ctx-prism-tick[data-reached=\"true\"]::before{background:#fca5a5;box-shadow:0 0 8px rgba(248,113,113,.85)}.agy-ctx-prism-tick[data-active=\"false\"]{display:none}.agy-ctx-popover[data-card-style=\"prism\"][data-animate=\"true\"] .agy-ctx-prism-tick{animation:agy-prism-tick-in 320ms cubic-bezier(.22,1,.36,1) 180ms backwards}.agy-ctx-prism-legend{display:grid;grid-template-columns:minmax(0,.82fr) minmax(0,1fr) minmax(0,1.25fr);gap:8px;align-items:start}.agy-ctx-prism-leg-item{display:flex;flex-direction:column;gap:2px;min-width:0}.agy-ctx-prism-leg-compact{text-align:right;align-items:flex-end}.agy-ctx-prism-leg-key{display:inline-flex;align-items:center;gap:5px;min-width:0;max-width:100%}.agy-ctx-prism-dot{width:6px;height:6px;border-radius:999px;flex-shrink:0}.agy-ctx-prism-dot-chat{background:#818cf8;box-shadow:0 0 7px rgba(129,140,248,.75)}.agy-ctx-prism-dot-overhead{background:#f59e0b;box-shadow:0 0 7px rgba(245,158,11,.7)}.agy-ctx-prism-dot-tick{width:2px;height:8px;border-radius:999px;background:rgba(248,250,252,.88);box-shadow:0 0 5px rgba(248,250,252,.55)}.agy-ctx-prism-leg-label{font-size:10px;font-weight:500;color:var(--agy-prism-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.agy-ctx-prism-leg-val{font-size:11.5px;font-weight:600;color:#e2e8f0;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}.agy-ctx-prism-leg-compact[data-reached=\"true\"] .agy-ctx-prism-leg-val{color:#f87171}.agy-ctx-prism-pills{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;padding:0 14px 11px 14px}.agy-ctx-prism-pill{min-width:0;padding:8px 9px 7px 9px;border-radius:10px;background:rgba(255,255,255,.028);border:1px solid rgba(255,255,255,.065);box-shadow:inset 0 1px 0 rgba(255,255,255,.05);transition:background 150ms ease,border-color 150ms ease,transform 150ms ease}.agy-ctx-prism-pill:hover{background:rgba(255,255,255,.048);border-color:rgba(255,255,255,.115);transform:translateY(-1px)}.agy-ctx-popover[data-card-style=\"prism\"][data-animate=\"true\"] .agy-ctx-prism-pill{animation:agy-prism-pill-in 300ms cubic-bezier(.22,1,.36,1) backwards}.agy-ctx-popover[data-card-style=\"prism\"][data-animate=\"true\"] .agy-ctx-prism-pill:nth-child(1){animation-delay:60ms}.agy-ctx-popover[data-card-style=\"prism\"][data-animate=\"true\"] .agy-ctx-prism-pill:nth-child(2){animation-delay:110ms}.agy-ctx-popover[data-card-style=\"prism\"][data-animate=\"true\"] .agy-ctx-prism-pill:nth-child(3){animation-delay:160ms}.agy-ctx-prism-pill-head{display:flex;align-items:center;gap:4px;font-size:10px;font-weight:500;color:var(--agy-prism-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.agy-ctx-prism-pill-ico{width:11px;height:11px;flex-shrink:0;display:block}.agy-ctx-prism-pill-ico-speed{color:#34d399}.agy-ctx-prism-pill-ico-cache{color:#a5b4fc}.agy-ctx-prism-pill-ico-reply{color:#fbbf24}.agy-ctx-prism-pill-val{margin-top:3px;font-size:13px;font-weight:650;letter-spacing:-.02em;line-height:1.22;color:#f1f5f9;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.agy-ctx-prism-pill-sub{margin-top:2px;font-size:9.5px;line-height:1.25;color:var(--agy-prism-dim);font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.agy-ctx-prism-wave-section{padding:0 14px 12px 14px}.agy-ctx-prism-wave-card{position:relative;padding:7px 10px 8px 10px;border-radius:10px;background:rgba(7,9,14,.58);border:1px solid rgba(255,255,255,.06);box-shadow:inset 0 1px 3px rgba(0,0,0,.38)}.agy-ctx-prism-wave-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px}.agy-ctx-prism-wave-title{font-size:9.5px;font-weight:600;letter-spacing:.065em;text-transform:uppercase;color:#6f7b91}.agy-ctx-prism-wave-readout{font-size:10px;font-weight:600;color:#6ee7b7;font-variant-numeric:tabular-nums}.agy-ctx-prism-wave-box{position:relative;width:100%;height:30px}.agy-ctx-prism-wave-box svg,.agy-ctx-prism-wave-svg{display:block;width:100%;height:30px;overflow:visible}.agy-ctx-prism-wave-grid{stroke:rgba(255,255,255,.07);stroke-width:1;stroke-dasharray:2 3}.agy-ctx-prism-wave-area{pointer-events:none}.agy-ctx-popover[data-card-style=\"prism\"][data-animate=\"true\"] .agy-ctx-prism-wave-area{animation:agy-prism-area-in 540ms ease 140ms backwards}.agy-ctx-prism-wave-line{fill:none;stroke:#34d399;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round;filter:drop-shadow(0 0 4px rgba(52,211,153,.52));transition:stroke-dashoffset 680ms cubic-bezier(.22,1,.36,1)}.agy-ctx-prism-wave-halo{fill:rgba(52,211,153,.24);transform-box:fill-box;transform-origin:center;animation:agy-prism-halo-pulse 2.6s ease-in-out infinite}.agy-ctx-prism-wave-dot{fill:#6ee7b7;stroke:#0d1118;stroke-width:1.4;filter:drop-shadow(0 0 5px rgba(52,211,153,.88));transform-box:fill-box;transform-origin:center}.agy-ctx-popover[data-card-style=\"prism\"][data-animate=\"true\"] .agy-ctx-prism-wave-dot{animation:agy-prism-dot-pop 320ms cubic-bezier(.34,1.56,.64,1) 520ms backwards}.agy-ctx-prism-wave-pt{fill:transparent;stroke:transparent;cursor:crosshair;transition:fill 120ms ease,stroke 120ms ease}.agy-ctx-prism-wave-pt:hover{fill:#a7f3d0;stroke:rgba(52,211,153,.45);stroke-width:4}.agy-ctx-prism-wave-tip{position:absolute;top:-22px;left:50%;transform:translate(-50%,3px);padding:2px 7px;border-radius:6px;background:rgba(10,12,18,.95);border:1px solid rgba(52,211,153,.32);box-shadow:0 6px 16px rgba(0,0,0,.58);color:#a7f3d0;font-size:10px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap;pointer-events:none;opacity:0;z-index:4;transition:opacity 130ms ease,transform 130ms ease}.agy-ctx-prism-wave-tip[data-visible=\"true\"],.agy-ctx-prism-wave-box:hover .agy-ctx-prism-wave-tip{opacity:1;transform:translate(-50%,0)}.agy-ctx-prism-footer{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 14px 10px 14px;background:rgba(255,255,255,.022);border-top:1px solid rgba(255,255,255,.06);font-variant-numeric:tabular-nums}.agy-ctx-prism-foot-group{display:flex;align-items:baseline;gap:6px;min-width:0}.agy-ctx-prism-foot-right{flex-shrink:0;text-align:right}.agy-ctx-prism-foot-label{font-size:10px;font-weight:500;color:#6f7b91;flex-shrink:0}.agy-ctx-prism-foot-val{font-size:11px;font-weight:500;color:var(--agy-prism-text-soft);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.agy-ctx-prism-notice{padding:6px 14px 9px 14px;font-size:10px;line-height:1.35;color:#78849a;background:rgba(255,255,255,.022);border-top:1px solid rgba(255,255,255,.04)}@keyframes agy-prism-card-in{from{opacity:0;transform:translateY(6px) scale(.985)}to{opacity:1;transform:translateY(0) scale(1)}}@keyframes agy-prism-glint{from{transform:translateX(-110%)}to{transform:translateX(120%)}}@keyframes agy-prism-tick-in{from{opacity:0;transform:translate(-50%,-4px)}to{opacity:1;transform:translate(-50%,0)}}@keyframes agy-prism-pill-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:translateY(0)}}@keyframes agy-prism-area-in{from{opacity:0}to{opacity:1}}@keyframes agy-prism-dot-pop{from{opacity:0;transform:scale(0)}to{opacity:1;transform:scale(1)}}@keyframes agy-prism-halo-pulse{0%,100%{opacity:.55;transform:scale(1)}50%{opacity:.15;transform:scale(1.45)}}@keyframes agy-prism-badge-pulse{0%,100%{opacity:1}50%{opacity:.45}}@media (prefers-reduced-motion:reduce){.agy-ctx-popover[data-card-style=\"prism\"],.agy-ctx-popover[data-card-style=\"prism\"] *,.agy-ctx-popover[data-card-style=\"prism\"] *::before,.agy-ctx-popover[data-card-style=\"prism\"] *::after{animation:none!important;transition-duration:.01ms!important}}.agy-ctx-popover[data-card-style=\"bento\"]{--bento-shell:#0D0F15;--bento-tile:#151924;--bento-tile-hover:#191E2C;--bento-border:rgba(255,255,255,0.06);--bento-border-hi:rgba(255,255,255,0.12);--bento-fg:#F1F5FA;--bento-muted:#7E88A0;--bento-dim:#566079;--bento-accent:#35D6A0;--bento-accent-rgb:53,214,160;--bento-sky:#38BDF8;--bento-sky-rgb:56,189,248;--bento-purple:#A78BFA;--bento-purple-rgb:167,139,250;width:372px;max-width:calc(100vw - 16px);padding:12px;border-radius:16px;background:var(--bento-shell);border:1px solid rgba(255,255,255,0.085);box-shadow:0 22px 54px rgba(0,0,0,0.68),0 4px 14px rgba(0,0,0,0.42),inset 0 1px 0 rgba(255,255,255,0.065);color:var(--bento-fg);font:12px/1.35 -apple-system,BlinkMacSystemFont,\"Segoe UI\",\"Inter\",sans-serif;font-variant-numeric:tabular-nums;box-sizing:border-box;pointer-events:auto;user-select:none}.agy-ctx-popover[data-card-style=\"bento\"] *,.agy-ctx-popover[data-card-style=\"bento\"] *::before,.agy-ctx-popover[data-card-style=\"bento\"] *::after{box-sizing:border-box}.agy-ctx-popover[data-card-style=\"bento\"][data-tone=\"warn\"]{--bento-accent:#FBBF24;--bento-accent-rgb:251,191,36}.agy-ctx-popover[data-card-style=\"bento\"][data-tone=\"danger\"]{--bento-accent:#F87171;--bento-accent-rgb:248,113,113}.agy-ctx-popover[data-card-style=\"bento\"][data-tone=\"muted\"]{--bento-accent:#94A3B8;--bento-accent-rgb:148,163,184}.agy-ctx-popover[data-card-style=\"bento\"][data-animate=\"true\"]{animation:agy-bento-shell-in 240ms cubic-bezier(0.22,1,0.36,1) both}.agy-ctx-popover[data-card-style=\"bento\"][data-animate=\"true\"] .agy-ctx-bento-tile{animation:agy-bento-tile-pop 440ms cubic-bezier(0.22,1.18,0.36,1) var(--bento-stagger,0ms) both}.agy-ctx-popover[data-card-style=\"bento\"][data-animate=\"true\"] .agy-ctx-bento-spark-line{stroke-dasharray:140;animation:agy-bento-spark-draw 620ms cubic-bezier(0.22,1,0.36,1) 110ms both}.agy-ctx-popover[data-card-style=\"bento\"][data-animate=\"true\"] .agy-ctx-bento-spark-dot{transform-box:fill-box;transform-origin:center;animation:agy-bento-dot-pop 320ms cubic-bezier(0.22,1.3,0.36,1) 520ms both}.agy-ctx-popover[data-card-style=\"bento\"][data-animate=\"true\"] .agy-ctx-bento-cell{animation:agy-bento-cell-in 300ms cubic-bezier(0.22,1,0.36,1) calc(170ms + var(--bento-cell-i,0) * 14ms) both}.agy-ctx-popover[data-card-style=\"bento\"][data-animate=\"true\"] .agy-ctx-bento-cell-latest{animation:agy-bento-cell-in 300ms cubic-bezier(0.22,1,0.36,1) calc(170ms + var(--bento-cell-i,0) * 14ms) both,agy-bento-beacon 2.4s ease-in-out 720ms infinite}.agy-ctx-popover[data-card-style=\"bento\"][data-collapsed=\"true\"] .agy-ctx-bento-body{display:none}.agy-ctx-popover[data-card-style=\"bento\"][data-collapsed=\"true\"] .agy-ctx-bento-head{margin-bottom:0}.agy-ctx-popover[data-card-style=\"bento\"][data-collapsed=\"true\"] .agy-ctx-bento-chevron{transform:rotate(-90deg)}.agy-ctx-bento-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;min-height:24px}.agy-ctx-bento-head-left{display:flex;align-items:center;gap:7px;min-width:0;flex:1}.agy-ctx-bento-model{font-size:12.5px;font-weight:600;letter-spacing:-0.015em;color:#F8FAFC;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}.agy-ctx-bento-badge{display:inline-flex;align-items:center;gap:4.5px;flex-shrink:0;padding:2px 7px;border-radius:9999px;font-size:9.5px;font-weight:600;letter-spacing:0.02em;line-height:1.2;background:rgba(148,163,184,0.12);border:1px solid rgba(148,163,184,0.22);color:#CBD5E1}.agy-ctx-bento-badge[data-source=\"actual\"]{background:rgba(var(--bento-accent-rgb),0.12);border-color:rgba(var(--bento-accent-rgb),0.28);color:var(--bento-accent)}.agy-ctx-bento-badge[data-source=\"estimated\"]{background:rgba(var(--bento-sky-rgb),0.11);border-color:rgba(var(--bento-sky-rgb),0.26);color:#7DD3FC}.agy-ctx-bento-badge-dot{width:5px;height:5px;border-radius:50%;background:currentColor;flex-shrink:0}.agy-ctx-bento-badge[data-source=\"actual\"] .agy-ctx-bento-badge-dot{box-shadow:0 0 6px currentColor;animation:agy-bento-pulse 2.2s ease-in-out infinite}.agy-ctx-bento-head-actions{display:flex;align-items:center;gap:4px;flex-shrink:0}.agy-ctx-popover[data-card-style=\"bento\"] .agy-ctx-gear-btn,.agy-ctx-bento-icon-btn{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border-radius:7px;border:1px solid var(--bento-border);background:var(--bento-tile);color:var(--bento-muted);cursor:pointer;outline:none;transition:background-color 140ms ease,border-color 140ms ease,color 140ms ease,transform 140ms ease}.agy-ctx-popover[data-card-style=\"bento\"] .agy-ctx-gear-btn:hover,.agy-ctx-bento-icon-btn:hover{background:#1D2333;border-color:rgba(255,255,255,0.14);color:#F8FAFC}.agy-ctx-popover[data-card-style=\"bento\"] .agy-ctx-gear-btn:active,.agy-ctx-bento-icon-btn:active{transform:scale(0.94)}.agy-ctx-popover[data-card-style=\"bento\"] .agy-ctx-gear-btn:focus-visible,.agy-ctx-bento-icon-btn:focus-visible{box-shadow:0 0 0 2px rgba(var(--bento-accent-rgb),0.45);border-color:rgba(var(--bento-accent-rgb),0.55);color:#F8FAFC}.agy-ctx-popover[data-card-style=\"bento\"] .agy-ctx-gear-btn svg,.agy-ctx-bento-icon-btn svg{width:13px;height:13px;display:block;flex-shrink:0;transition:transform 200ms cubic-bezier(0.22,1,0.36,1)}.agy-ctx-popover[data-card-style=\"bento\"] .agy-ctx-gear-btn:hover svg{transform:rotate(32deg)}.agy-ctx-bento-collapse-btn:hover .agy-ctx-bento-chevron{transform:translateY(1px)}.agy-ctx-popover[data-card-style=\"bento\"][data-collapsed=\"true\"] .agy-ctx-bento-collapse-btn:hover .agy-ctx-bento-chevron{transform:rotate(-90deg) translateY(1px)}.agy-ctx-bento-chevron{transition:transform 200ms cubic-bezier(0.22,1,0.36,1)}.agy-ctx-bento-body{display:flex;flex-direction:column;gap:8px}.agy-ctx-bento-tile{position:relative;background:var(--bento-tile);border:1px solid var(--bento-border);border-radius:12px;box-shadow:inset 0 1px 0 rgba(255,255,255,0.04);transition:border-color 180ms ease,background-color 180ms ease,box-shadow 180ms ease}.agy-ctx-bento-tile:hover{background:var(--bento-tile-hover);border-color:var(--bento-border-hi)}.agy-ctx-bento-label{font-size:9px;font-weight:600;letter-spacing:0.06em;text-transform:uppercase;color:var(--bento-muted);line-height:1.15;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.agy-ctx-bento-label-wrap{display:inline-flex;align-items:center;gap:5px;min-width:0}.agy-ctx-bento-dot{width:5px;height:5px;border-radius:50%;flex-shrink:0}.agy-ctx-bento-dot-emerald{background:var(--bento-accent);box-shadow:0 0 6px rgba(var(--bento-accent-rgb),0.7)}.agy-ctx-bento-dot-sky{background:var(--bento-sky);box-shadow:0 0 6px rgba(var(--bento-sky-rgb),0.7)}.agy-ctx-bento-dot-purple{background:var(--bento-purple);box-shadow:0 0 6px rgba(var(--bento-purple-rgb),0.7)}.agy-ctx-bento-hero{display:grid;grid-template-columns:126px minmax(0,1fr);gap:8px;align-items:stretch}.agy-ctx-bento-meter{min-height:128px;overflow:hidden;display:flex;flex-direction:column;background:linear-gradient(180deg,#171C29 0%,#121622 100%);isolation:isolate}.agy-ctx-bento-meter::before{content:\"\";position:absolute;inset:0;z-index:4;pointer-events:none;background:linear-gradient(138deg,rgba(255,255,255,0.05) 0%,transparent 42%),repeating-linear-gradient(0deg,rgba(255,255,255,0.08) 0 1px,transparent 1px 25%);background-size:100% 100%,5px 100%;background-repeat:no-repeat,no-repeat;background-position:0 0,left 0}.agy-ctx-bento-meter:hover{border-color:rgba(var(--bento-accent-rgb),0.34);box-shadow:inset 0 1px 0 rgba(255,255,255,0.06),0 0 22px -8px rgba(var(--bento-accent-rgb),0.28)}.agy-ctx-bento-threshold{position:absolute;left:0;right:0;height:0;border-top:1px dashed rgba(251,191,36,0.34);z-index:2;pointer-events:none}.agy-ctx-bento-threshold-tag{position:absolute;right:5px;top:2px;font-size:8px;font-weight:600;color:rgba(251,191,36,0.62);letter-spacing:0.02em;line-height:1}.agy-ctx-bento-liquid{position:absolute;left:0;right:0;bottom:0;z-index:1;height:var(--bento-fill-pct,0%);max-height:100%;overflow:hidden;pointer-events:none;transition:height 580ms cubic-bezier(0.22,1,0.36,1);will-change:height}.agy-ctx-bento-wave-wrap{position:absolute;top:0;left:0;right:0;height:10px;overflow:hidden}.agy-ctx-bento-wave{position:absolute;top:0;left:0;width:200%;height:10px;display:block}.agy-ctx-bento-wave-back{fill:rgba(var(--bento-accent-rgb),0.14);animation:agy-bento-wave-back 6.4s linear infinite}.agy-ctx-bento-wave-front{animation:agy-bento-wave-front 4.1s linear infinite}.agy-ctx-bento-wave-fill{fill:rgba(var(--bento-accent-rgb),0.29)}.agy-ctx-bento-wave-crest{fill:none;stroke:rgba(var(--bento-accent-rgb),0.95);stroke-width:1.45;filter:drop-shadow(0 0 4px rgba(var(--bento-accent-rgb),0.85))}.agy-ctx-bento-liquid-body{position:absolute;top:10px;left:0;right:0;bottom:0;background:linear-gradient(180deg,rgba(var(--bento-accent-rgb),0.39) 0%,rgba(var(--bento-accent-rgb),0.21) 52%,rgba(var(--bento-accent-rgb),0.11) 100%)}.agy-ctx-bento-liquid-body::after{content:\"\";position:absolute;inset:0;background:radial-gradient(90% 60% at 50% 100%,rgba(var(--bento-accent-rgb),0.26) 0%,transparent 75%)}.agy-ctx-bento-meniscus-glow{position:absolute;top:2px;left:-45%;width:55%;height:6px;border-radius:9999px;background:radial-gradient(ellipse at center,rgba(255,255,255,0.68) 0%,rgba(var(--bento-accent-rgb),0.55) 45%,transparent 75%);filter:blur(2px);opacity:0.75;animation:agy-bento-shimmer 3.8s ease-in-out infinite}.agy-ctx-bento-meter-content{position:relative;z-index:3;flex:1;display:flex;flex-direction:column;align-items:center;justify-content:space-between;padding:9px 8px 8px;text-align:center}.agy-ctx-bento-meter-center{display:flex;flex-direction:column;align-items:center;gap:2px;margin:auto 0}.agy-ctx-bento-pct{font-size:26px;font-weight:750;line-height:1.02;letter-spacing:-0.035em;color:#F8FAFC;text-shadow:0 2px 12px rgba(7,10,16,0.92),0 0 18px rgba(var(--bento-accent-rgb),0.22)}.agy-ctx-bento-ratio{font-size:10.5px;font-weight:500;color:#CBD5E1;letter-spacing:-0.01em;text-shadow:0 1px 6px rgba(7,10,16,0.92);white-space:nowrap}.agy-ctx-bento-ratio-sep{color:#64748B;margin:0 1.5px}.agy-ctx-bento-meter-sub{font-size:9.5px;font-weight:600;color:var(--bento-accent);letter-spacing:0.01em;text-shadow:0 1px 6px rgba(7,10,16,0.95);white-space:nowrap}.agy-ctx-bento-hero-right{display:grid;grid-template-rows:1fr 1fr;gap:8px;min-width:0}.agy-ctx-bento-kpi{padding:8px 10px;display:flex;flex-direction:column;justify-content:space-between;gap:5px;min-width:0;overflow:hidden}.agy-ctx-bento-speed:hover{border-color:rgba(var(--bento-sky-rgb),0.3)}.agy-ctx-bento-cache:hover{border-color:rgba(var(--bento-purple-rgb),0.3)}.agy-ctx-bento-kpi-top{display:flex;align-items:center;justify-content:space-between;gap:6px;min-width:0}.agy-ctx-bento-ttft{font-size:9.5px;font-weight:600;color:#7DD3FC;background:rgba(var(--bento-sky-rgb),0.1);border:1px solid rgba(var(--bento-sky-rgb),0.2);padding:1px 6px;border-radius:9999px;white-space:nowrap;flex-shrink:0}.agy-ctx-bento-kpi-main{display:flex;align-items:flex-end;justify-content:space-between;gap:8px;min-width:0}.agy-ctx-bento-kpi-figure{display:inline-flex;align-items:baseline;gap:3px;min-width:0;flex-shrink:0}.agy-ctx-bento-kpi-val{font-size:20px;font-weight:700;line-height:1;letter-spacing:-0.03em;color:#F8FAFC}.agy-ctx-bento-sky{color:var(--bento-sky);text-shadow:0 0 16px rgba(var(--bento-sky-rgb),0.24)}.agy-ctx-bento-purple{color:var(--bento-purple);text-shadow:0 0 16px rgba(var(--bento-purple-rgb),0.26)}.agy-ctx-bento-kpi-unit{font-size:10.5px;font-weight:600;color:var(--bento-muted)}.agy-ctx-bento-spark{width:68px;height:22px;display:block;flex-shrink:0;overflow:visible}.agy-ctx-bento-spark-area{fill:rgba(var(--bento-sky-rgb),0.14)}.agy-ctx-bento-spark-line{fill:none;stroke:var(--bento-sky);stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;filter:drop-shadow(0 0 4px rgba(var(--bento-sky-rgb),0.55))}.agy-ctx-bento-spark-dot{fill:#E0F2FE;stroke:var(--bento-sky);stroke-width:1.5;filter:drop-shadow(0 0 4px rgba(var(--bento-sky-rgb),0.9))}.agy-ctx-bento-cache-bar{width:54px;height:4px;border-radius:9999px;background:rgba(255,255,255,0.07);overflow:hidden;flex-shrink:0}.agy-ctx-bento-cache-fill{height:100%;border-radius:9999px;background:linear-gradient(90deg,rgba(var(--bento-purple-rgb),0.65),var(--bento-purple));box-shadow:0 0 8px rgba(var(--bento-purple-rgb),0.55);transition:width 540ms cubic-bezier(0.22,1,0.36,1) 60ms}.agy-ctx-bento-cache-meta{font-size:10px;font-weight:500;color:#98A3BA;line-height:1.2;text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;padding-bottom:1px}.agy-ctx-bento-strip{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.agy-ctx-bento-mini{padding:8px 9px;display:flex;flex-direction:column;gap:3px;min-width:0}.agy-ctx-bento-mini-head{display:flex;align-items:center;justify-content:space-between;gap:4px;min-width:0}.agy-ctx-bento-mini-tag{font-size:8.5px;font-weight:600;color:var(--bento-dim);flex-shrink:0}.agy-ctx-bento-mini-val{font-size:12.5px;font-weight:700;color:#F1F5FA;letter-spacing:-0.015em;line-height:1.15;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.agy-ctx-bento-accent-text{color:var(--bento-accent)}.agy-ctx-bento-mini-sub{font-size:9.5px;font-weight:500;color:var(--bento-muted);line-height:1.15;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.agy-ctx-bento-footer-row{display:grid;grid-template-columns:1.46fr 1fr;gap:8px}.agy-ctx-bento-session,.agy-ctx-bento-turns{padding:8px 10px;display:flex;flex-direction:column;justify-content:space-between;gap:4px;min-width:0}.agy-ctx-bento-footer-top{display:flex;align-items:center;justify-content:space-between;gap:6px;min-width:0}.agy-ctx-bento-reply-chip{font-size:9px;font-weight:500;color:#94A3B8;background:rgba(255,255,255,0.045);border:1px solid rgba(255,255,255,0.07);border-radius:9999px;padding:1px 6px;white-space:nowrap;flex-shrink:0}.agy-ctx-bento-reply-chip strong{color:#E2E8F0;font-weight:600}.agy-ctx-bento-session-val{display:flex;align-items:baseline;gap:4px;font-size:12px;font-weight:600;color:#EEF2F9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.agy-ctx-bento-dim{font-style:normal;font-size:10px;font-weight:500;color:var(--bento-muted)}.agy-ctx-bento-dot-sep{color:var(--bento-dim);font-weight:400}.agy-ctx-bento-turns-val{display:flex;align-items:baseline;gap:5px;font-size:12.5px;font-weight:700;line-height:1.2;white-space:nowrap}.agy-ctx-bento-turns-num{color:#F1F5FA}.agy-ctx-bento-compacts-num{color:var(--bento-muted)}.agy-ctx-bento-compacts-num[data-nonzero=\"true\"]{color:var(--bento-accent)}.agy-ctx-bento-history{padding:8px 10px 9px;display:flex;flex-direction:column;gap:6px}.agy-ctx-bento-history-top{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0}.agy-ctx-bento-legend{display:inline-flex;align-items:center;gap:6px;font-size:9.5px;font-weight:500;color:var(--bento-muted);white-space:nowrap;flex-shrink:0}.agy-ctx-bento-legend-item{display:inline-flex;align-items:center;gap:3.5px}.agy-ctx-bento-matrix{display:flex;flex-direction:column;gap:3.5px}.agy-ctx-bento-matrix-row{display:grid;grid-template-columns:repeat(16,minmax(0,1fr));gap:3px}.agy-ctx-bento-cell{height:7px;border-radius:2.5px;background:rgba(255,255,255,0.045);border:1px solid rgba(255,255,255,0.03);transition:transform 140ms ease,border-color 140ms ease,filter 140ms ease}.agy-ctx-bento-cell:hover{transform:scale(1.22);border-color:rgba(255,255,255,0.45);filter:brightness(1.18);z-index:2}.agy-ctx-bento-matrix-row[data-row=\"context\"] .agy-ctx-bento-cell[data-level=\"1\"]{background:rgba(var(--bento-accent-rgb),0.14);border-color:rgba(var(--bento-accent-rgb),0.14)}.agy-ctx-bento-matrix-row[data-row=\"context\"] .agy-ctx-bento-cell[data-level=\"2\"]{background:rgba(var(--bento-accent-rgb),0.28);border-color:rgba(var(--bento-accent-rgb),0.22)}.agy-ctx-bento-matrix-row[data-row=\"context\"] .agy-ctx-bento-cell[data-level=\"3\"]{background:rgba(var(--bento-accent-rgb),0.48);border-color:rgba(var(--bento-accent-rgb),0.34)}.agy-ctx-bento-matrix-row[data-row=\"context\"] .agy-ctx-bento-cell[data-level=\"4\"]{background:rgba(var(--bento-accent-rgb),0.74);border-color:rgba(var(--bento-accent-rgb),0.55);box-shadow:0 0 6px rgba(var(--bento-accent-rgb),0.32)}.agy-ctx-bento-matrix-row[data-row=\"context\"] .agy-ctx-bento-cell[data-level=\"5\"]{background:var(--bento-accent);border-color:rgba(255,255,255,0.36);box-shadow:0 0 9px rgba(var(--bento-accent-rgb),0.68)}.agy-ctx-bento-matrix-row[data-row=\"cache\"] .agy-ctx-bento-cell[data-level=\"1\"]{background:rgba(var(--bento-purple-rgb),0.14);border-color:rgba(var(--bento-purple-rgb),0.14)}.agy-ctx-bento-matrix-row[data-row=\"cache\"] .agy-ctx-bento-cell[data-level=\"2\"]{background:rgba(var(--bento-purple-rgb),0.27);border-color:rgba(var(--bento-purple-rgb),0.2)}.agy-ctx-bento-matrix-row[data-row=\"cache\"] .agy-ctx-bento-cell[data-level=\"3\"]{background:rgba(var(--bento-purple-rgb),0.46);border-color:rgba(var(--bento-purple-rgb),0.34)}.agy-ctx-bento-matrix-row[data-row=\"cache\"] .agy-ctx-bento-cell[data-level=\"4\"]{background:rgba(var(--bento-purple-rgb),0.72);border-color:rgba(var(--bento-purple-rgb),0.54);box-shadow:0 0 6px rgba(var(--bento-purple-rgb),0.32)}.agy-ctx-bento-matrix-row[data-row=\"cache\"] .agy-ctx-bento-cell[data-level=\"5\"]{background:linear-gradient(90deg,var(--bento-purple),var(--bento-sky));border-color:rgba(255,255,255,0.35);box-shadow:0 0 9px rgba(var(--bento-purple-rgb),0.62)}.agy-ctx-bento-cell-compact{background:rgba(251,191,36,0.75)!important;border-color:rgba(254,243,199,0.55)!important;box-shadow:0 0 7px rgba(251,191,36,0.55)!important}.agy-ctx-bento-cell-latest{animation:agy-bento-beacon 2.4s ease-in-out infinite}.agy-ctx-bento-footnote{font-size:10px;color:var(--bento-muted);line-height:1.35;padding:0 2px}@keyframes agy-bento-shell-in{0%{opacity:0;transform:translateY(6px) scale(0.985)}100%{opacity:1;transform:translateY(0) scale(1)}}@keyframes agy-bento-tile-pop{0%{opacity:0;transform:translateY(5px) scale(0.96)}68%{opacity:1;transform:translateY(-0.5px) scale(1.008)}100%{opacity:1;transform:translateY(0) scale(1)}}@keyframes agy-bento-wave-front{0%{transform:translate3d(0,0,0)}100%{transform:translate3d(-50%,0,0)}}@keyframes agy-bento-wave-back{0%{transform:translate3d(-50%,0,0)}100%{transform:translate3d(0,0,0)}}@keyframes agy-bento-shimmer{0%{transform:translateX(0);opacity:0.25}50%{transform:translateX(230%);opacity:0.88}100%{transform:translateX(0);opacity:0.25}}@keyframes agy-bento-pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:0.45;transform:scale(0.84)}}@keyframes agy-bento-spark-draw{0%{stroke-dashoffset:140}100%{stroke-dashoffset:0}}@keyframes agy-bento-dot-pop{0%{opacity:0;transform:scale(0.2)}100%{opacity:1;transform:scale(1)}}@keyframes agy-bento-cell-in{0%{opacity:0;transform:scale(0.62)}100%{opacity:1;transform:scale(1)}}@keyframes agy-bento-beacon{0%,100%{filter:brightness(1)}50%{filter:brightness(1.38)}}@media (prefers-reduced-motion:reduce){.agy-ctx-popover[data-card-style=\"bento\"],.agy-ctx-popover[data-card-style=\"bento\"] *{animation:none!important;transition-duration:1ms!important}}.agy-ctx-popover[data-card-style=\"precision\"],.agy-ctx-prec-card{--prec-bg:#0C0D10;--prec-surface:#111319;--prec-well:#08090C;--prec-hairline:#222530;--prec-hairline-soft:#171A23;--prec-hairline-strong:#323747;--prec-ink:#F3F4F6;--prec-ink-2:#C4C9D4;--prec-muted:#7E8596;--prec-dim:#525869;--prec-sky:#38BDF8;--prec-indigo:#818CF8;--prec-amber:#F59E0B;--prec-emerald:#35D6A0;--prec-red:#F87171;--prec-accent:#35D6A0;--prec-sans:\"Inter\",\"Helvetica Neue\",-apple-system,BlinkMacSystemFont,\"Segoe UI\",sans-serif;--prec-mono:\"JetBrains Mono\",\"SF Mono\",\"Cascadia Mono\",\"Fira Code\",ui-monospace,SFMono-Regular,Menlo,monospace;box-sizing:border-box}.agy-ctx-popover[data-card-style=\"precision\"] *,.agy-ctx-prec-card *{box-sizing:border-box}.agy-ctx-popover[data-card-style=\"precision\"]{width:364px;max-width:calc(100vw - 16px);padding:0;border-radius:6px;background:var(--prec-bg);border:1px solid var(--prec-hairline);box-shadow:0 18px 44px rgba(0,0,0,.72),0 2px 6px rgba(0,0,0,.45),inset 0 1px 0 rgba(255,255,255,.045);color:var(--prec-ink);font:11.5px/1.35 var(--prec-sans);pointer-events:auto;overflow:hidden;-webkit-font-smoothing:antialiased}.agy-ctx-prec-card{width:100%;background:var(--prec-bg);color:var(--prec-ink);font-family:var(--prec-sans)}.agy-ctx-popover[data-card-style=\"precision\"][data-level=\"warn\"],.agy-ctx-prec-card[data-level=\"warn\"]{--prec-accent:var(--prec-amber)}.agy-ctx-popover[data-card-style=\"precision\"][data-level=\"danger\"],.agy-ctx-prec-card[data-level=\"danger\"]{--prec-accent:var(--prec-red)}.agy-ctx-popover[data-card-style=\"precision\"][data-level=\"muted\"],.agy-ctx-prec-card[data-level=\"muted\"]{--prec-accent:var(--prec-muted)}.agy-ctx-popover[data-card-style=\"precision\"][data-animate=\"true\"],.agy-ctx-prec-card[data-animate=\"true\"],.agy-ctx-prec-animate{animation:agy-prec-card-in 180ms cubic-bezier(.16,1,.3,1) both}.agy-ctx-prec-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px 8px 14px;border-bottom:1px solid var(--prec-hairline);background:linear-gradient(180deg,rgba(255,255,255,.022) 0%,rgba(255,255,255,0) 100%)}.agy-ctx-prec-head-left{display:flex;align-items:center;gap:7px;min-width:0;flex:1}.agy-ctx-prec-accent-bar{width:2px;height:12px;border-radius:1px;background:var(--prec-accent);flex-shrink:0}.agy-ctx-prec-model{font-size:12px;font-weight:600;letter-spacing:-.015em;color:var(--prec-ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}.agy-ctx-prec-badge{display:inline-flex;align-items:center;gap:4px;flex-shrink:0;padding:2px 6px;border-radius:2px;border:1px solid color-mix(in srgb,var(--prec-emerald) 38%,transparent);background:color-mix(in srgb,var(--prec-emerald) 9%,transparent);color:var(--prec-emerald);font:600 9px/1 var(--prec-mono);letter-spacing:.09em;text-transform:uppercase}.agy-ctx-prec-badge-dot{width:4px;height:4px;border-radius:50%;background:currentColor;flex-shrink:0}.agy-ctx-prec-badge[data-source=\"actual\"] .agy-ctx-prec-badge-dot{animation:agy-prec-live-pulse 2.6s ease-in-out infinite}.agy-ctx-prec-badge[data-source=\"estimated\"]{border-color:color-mix(in srgb,var(--prec-amber) 38%,transparent);background:color-mix(in srgb,var(--prec-amber) 9%,transparent);color:var(--prec-amber)}.agy-ctx-prec-badge[data-source=\"unavailable\"]{border-color:var(--prec-hairline-strong);background:var(--prec-surface);color:var(--prec-muted)}.agy-ctx-prec-head-actions{display:flex;align-items:center;gap:2px;flex-shrink:0}.agy-ctx-popover[data-card-style=\"precision\"] .agy-ctx-gear-btn,.agy-ctx-prec-icon-btn{appearance:none;display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;padding:0;margin:0;border-radius:3px;border:1px solid transparent;background:transparent;color:var(--prec-muted);cursor:pointer;outline:none;transition:background 110ms ease,border-color 110ms ease,color 110ms ease}.agy-ctx-popover[data-card-style=\"precision\"] .agy-ctx-gear-btn:hover,.agy-ctx-prec-icon-btn:hover{background:#161922;border-color:#2A2E3D;color:var(--prec-ink)}.agy-ctx-popover[data-card-style=\"precision\"] .agy-ctx-gear-btn:focus-visible,.agy-ctx-prec-icon-btn:focus-visible{border-color:var(--prec-sky);color:var(--prec-ink)}.agy-ctx-popover[data-card-style=\"precision\"] .agy-ctx-gear-btn:active,.agy-ctx-prec-icon-btn:active{background:#1C202C}.agy-ctx-prec-icon-btn svg{display:block;flex-shrink:0;transition:transform 160ms cubic-bezier(.16,1,.3,1)}.agy-ctx-popover[data-card-style=\"precision\"][data-collapsed=\"true\"] .agy-ctx-prec-collapse-btn svg,.agy-ctx-prec-card[data-collapsed=\"true\"] .agy-ctx-prec-collapse-btn svg{transform:rotate(180deg)}.agy-ctx-prec-hero{padding:12px 14px 11px;background:var(--prec-bg)}.agy-ctx-prec-hero-top{display:flex;align-items:flex-end;justify-content:space-between;gap:12px}.agy-ctx-prec-pct{display:inline-flex;align-items:baseline;gap:2px;font-family:var(--prec-sans);font-variant-numeric:tabular-nums;line-height:.9;flex-shrink:0}.agy-ctx-prec-pct-val{font-size:35px;font-weight:600;letter-spacing:-.045em;color:var(--prec-ink)}.agy-ctx-prec-pct-sym{font-family:var(--prec-mono);font-size:14px;font-weight:500;color:var(--prec-muted);transform:translateY(-1px)}.agy-ctx-prec-hero-meta{display:flex;flex-direction:column;align-items:flex-end;gap:2px;min-width:0;text-align:right}.agy-ctx-prec-micro{font:600 9px/1 var(--prec-mono);letter-spacing:.14em;text-transform:uppercase;color:var(--prec-muted)}.agy-ctx-prec-tokens{font:500 12px/1.25 var(--prec-mono);font-variant-numeric:tabular-nums;white-space:nowrap}.agy-ctx-prec-tokens-used{color:var(--prec-ink);font-weight:600}.agy-ctx-prec-tokens-sep{color:var(--prec-dim);margin:0 3px}.agy-ctx-prec-tokens-max{color:#8E96A8}.agy-ctx-prec-tokens-sub{font:500 9px/1 var(--prec-mono);letter-spacing:.08em;text-transform:uppercase;color:var(--prec-dim);white-space:nowrap}.agy-ctx-prec-ruler-wrap{margin-top:11px}.agy-ctx-prec-ruler-frame{position:relative;padding:3px;border-radius:2px;background:var(--prec-well);border:1px solid #1E212C}.agy-ctx-prec-ruler{position:relative;display:grid;grid-template-columns:repeat(24,minmax(0,1fr));gap:2px;height:15px}.agy-ctx-prec-seg{display:block;height:100%;border-radius:1px;background:#171922;box-shadow:inset 0 0 0 1px #232735;transform-origin:center bottom;will-change:transform,opacity}.agy-ctx-prec-seg[data-zone=\"compact\"]{background:rgba(245,158,11,.06);box-shadow:inset 0 0 0 1px rgba(245,158,11,.24)}.agy-ctx-prec-seg[data-active=\"1\"]{--prec-seg-color:var(--prec-accent);--prec-seg-shadow:inset 0 1px 0 rgba(255,255,255,.28);background:var(--prec-seg-color);box-shadow:var(--prec-seg-shadow)}.agy-ctx-prec-seg[data-active=\"1\"][data-zone=\"compact\"]{--prec-seg-color:var(--prec-amber)}.agy-ctx-popover[data-card-style=\"precision\"][data-level=\"danger\"] .agy-ctx-prec-seg[data-active=\"1\"][data-zone=\"compact\"],.agy-ctx-prec-card[data-level=\"danger\"] .agy-ctx-prec-seg[data-active=\"1\"][data-zone=\"compact\"]{--prec-seg-color:var(--prec-red)}.agy-ctx-prec-seg[data-active=\"1\"][data-head=\"1\"]{--prec-seg-shadow:inset 0 1.5px 0 rgba(255,255,255,.55),0 0 6px color-mix(in srgb,var(--prec-seg-color,var(--prec-accent)) 32%,transparent);box-shadow:var(--prec-seg-shadow)}.agy-ctx-popover[data-card-style=\"precision\"][data-animate=\"true\"] .agy-ctx-prec-seg[data-active=\"1\"],.agy-ctx-prec-card[data-animate=\"true\"] .agy-ctx-prec-seg[data-active=\"1\"],.agy-ctx-prec-animate .agy-ctx-prec-seg[data-active=\"1\"]{animation:agy-prec-seg-ignite 240ms cubic-bezier(.16,1,.3,1) calc(var(--seg-i,0) * 14ms + 30ms) both}.agy-ctx-prec-threshold-pin{position:absolute;left:var(--compact-pct,80%);top:-4px;bottom:-4px;width:1px;background:var(--prec-amber);transform:translateX(-.5px);pointer-events:none;z-index:2}.agy-ctx-prec-threshold-pin::before{content:\"\";position:absolute;top:0;left:-2px;width:5px;height:2px;background:var(--prec-amber)}.agy-ctx-prec-ticks{position:relative;height:15px;margin:4px 4px 0;border-top:1px solid #1C202B}.agy-ctx-prec-tick{position:absolute;top:4px;left:var(--tick-pos,0%);transform:translateX(-50%);font:500 8.5px/1 var(--prec-mono);font-variant-numeric:tabular-nums;color:var(--prec-dim);white-space:nowrap;user-select:none}.agy-ctx-prec-tick::before{content:\"\";position:absolute;top:-5px;left:50%;width:1px;height:3px;background:#2C3142;transform:translateX(-.5px)}.agy-ctx-prec-tick[data-pos=\"start\"]{transform:none}.agy-ctx-prec-tick[data-pos=\"start\"]::before{left:0;transform:none}.agy-ctx-prec-tick[data-pos=\"end\"]{transform:translateX(-100%)}.agy-ctx-prec-tick[data-pos=\"end\"]::before{left:auto;right:0;transform:none}.agy-ctx-prec-tick-compact{color:var(--prec-amber);font-weight:600}.agy-ctx-prec-tick-compact::before{background:var(--prec-amber);height:4px}.agy-ctx-popover[data-card-style=\"precision\"][data-collapsed=\"true\"] .agy-ctx-prec-details,.agy-ctx-popover[data-card-style=\"precision\"][data-collapsed=\"true\"] .agy-ctx-prec-history,.agy-ctx-popover[data-card-style=\"precision\"][data-collapsed=\"true\"] .agy-ctx-prec-foot,.agy-ctx-prec-card[data-collapsed=\"true\"] .agy-ctx-prec-details,.agy-ctx-prec-card[data-collapsed=\"true\"] .agy-ctx-prec-history,.agy-ctx-prec-card[data-collapsed=\"true\"] .agy-ctx-prec-foot{display:none}.agy-ctx-prec-sec{border-top:1px solid var(--prec-hairline)}.agy-ctx-prec-sec-head{display:flex;align-items:center;justify-content:space-between;padding:5px 14px 4px;background:rgba(255,255,255,.016);border-bottom:1px solid var(--prec-hairline-soft)}.agy-ctx-prec-sec-title{font:600 8.5px/1 var(--prec-mono);letter-spacing:.15em;text-transform:uppercase;color:#6E7588}.agy-ctx-prec-sec-code{font:500 8.5px/1 var(--prec-mono);letter-spacing:.08em;color:#424858}.agy-ctx-prec-rows{display:flex;flex-direction:column}.agy-ctx-prec-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:4.5px 14px;border-bottom:1px solid #141720;font-size:11px;line-height:1.3;transition:background 100ms ease}.agy-ctx-prec-row:last-child{border-bottom:none}.agy-ctx-prec-row:hover{background:rgba(255,255,255,.02)}.agy-ctx-prec-key{display:inline-flex;align-items:center;gap:7px;color:#9BA2B4;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.agy-ctx-prec-dot{width:6px;height:6px;border-radius:50%;flex-shrink:0}.agy-ctx-prec-dot-sky{background:var(--prec-sky)}.agy-ctx-prec-dot-indigo{background:var(--prec-indigo)}.agy-ctx-prec-dot-amber{background:var(--prec-amber)}.agy-ctx-prec-dot-emerald{background:var(--prec-emerald)}.agy-ctx-prec-dot-red{background:var(--prec-red)}.agy-ctx-prec-val{font:500 11px/1.25 var(--prec-mono);font-variant-numeric:tabular-nums;color:#ECEEF2;text-align:right;white-space:nowrap;flex-shrink:0}.agy-ctx-prec-dim{color:#6B7285;font-weight:400}.agy-ctx-prec-val-emerald{color:var(--prec-emerald);font-weight:600}.agy-ctx-prec-val-amber{color:var(--prec-amber);font-weight:600}.agy-ctx-prec-val-red{color:var(--prec-red);font-weight:600}.agy-ctx-prec-val-sky{color:var(--prec-sky);font-weight:600}.agy-ctx-prec-history{border-top:1px solid var(--prec-hairline);padding:8px 14px 10px;background:#090A0D}.agy-ctx-prec-hist-head{display:flex;align-items:center;justify-content:space-between;gap:8px}.agy-ctx-prec-hist-meta{font:500 8.5px/1 var(--prec-mono);letter-spacing:.08em;text-transform:uppercase;color:var(--prec-dim);font-variant-numeric:tabular-nums}.agy-ctx-prec-hist-body{display:flex;align-items:stretch;gap:8px;margin-top:8px}.agy-ctx-prec-hist-bars{position:relative;flex:1;min-width:0;height:36px;display:flex;align-items:flex-end;justify-content:space-between;padding:0 2px;border-bottom:1px solid #2A2E3B}.agy-ctx-prec-hist-ref{position:absolute;left:0;right:0;bottom:var(--compact-pct,80%);height:0;border-top:1px dashed rgba(245,158,11,.32);pointer-events:none}.agy-ctx-prec-hist-col{position:relative;width:2px;height:var(--h,10%);min-height:2px;border-radius:1px 1px 0 0;background:#3D4354;flex-shrink:0;transform-origin:center bottom}.agy-ctx-prec-hist-col[data-empty=\"1\"]{height:2px!important;background:#1E222E}.agy-ctx-prec-hist-col[data-recent=\"1\"]{background:#6B738A}.agy-ctx-prec-hist-col[data-compacted=\"1\"]::before{content:\"\";position:absolute;left:-1px;bottom:-3px;width:4px;height:2px;background:var(--prec-amber)}.agy-ctx-prec-hist-col[data-current=\"1\"]{background:var(--prec-accent)}.agy-ctx-prec-hist-col[data-current=\"1\"]::after{content:\"\";position:absolute;top:-2.5px;left:50%;width:5px;height:5px;border-radius:50%;background:var(--prec-accent);transform:translateX(-50%);box-shadow:0 0 0 2px #090A0D,0 0 7px color-mix(in srgb,var(--prec-accent) 60%,transparent)}.agy-ctx-popover[data-card-style=\"precision\"][data-animate=\"true\"] .agy-ctx-prec-hist-col,.agy-ctx-prec-card[data-animate=\"true\"] .agy-ctx-prec-hist-col,.agy-ctx-prec-animate .agy-ctx-prec-hist-col{animation:agy-prec-bar-rise 260ms cubic-bezier(.16,1,.3,1) calc(var(--col-i,0) * 14ms + 70ms) both}.agy-ctx-prec-hist-axis{position:relative;width:46px;flex-shrink:0;height:36px}.agy-ctx-prec-hist-badge{position:absolute;right:0;bottom:clamp(0px,calc(var(--curr-pct,0%) - 8px),calc(100% - 17px));display:inline-flex;align-items:center;justify-content:center;height:17px;padding:0 5px;border-radius:2px;background:color-mix(in srgb,var(--prec-accent) 12%,var(--prec-bg));border:1px solid color-mix(in srgb,var(--prec-accent) 46%,transparent);color:var(--prec-accent);font:600 9.5px/1 var(--prec-mono);font-variant-numeric:tabular-nums;white-space:nowrap}.agy-ctx-prec-hist-badge::before{content:\"\";position:absolute;left:-6px;top:50%;width:5px;height:1px;background:color-mix(in srgb,var(--prec-accent) 55%,transparent);transform:translateY(-.5px)}.agy-ctx-popover[data-card-style=\"precision\"][data-animate=\"true\"] .agy-ctx-prec-hist-badge,.agy-ctx-prec-card[data-animate=\"true\"] .agy-ctx-prec-hist-badge,.agy-ctx-prec-animate .agy-ctx-prec-hist-badge{animation:agy-prec-badge-in 220ms cubic-bezier(.16,1,.3,1) 240ms both}.agy-ctx-prec-foot{border-top:1px solid var(--prec-hairline);padding:6px 14px;background:var(--prec-well);font:400 9.5px/1.35 var(--prec-mono);color:var(--prec-muted)}@keyframes agy-prec-card-in{0%{opacity:0;transform:translateY(4px)}100%{opacity:1;transform:translateY(0)}}@keyframes agy-prec-seg-ignite{0%{background:#171922;box-shadow:inset 0 0 0 1px #232735;transform:scaleY(.45);opacity:.38;filter:brightness(1)}52%{background:var(--prec-seg-color,var(--prec-accent));box-shadow:inset 0 1px 0 rgba(255,255,255,.72),0 0 8px color-mix(in srgb,var(--prec-seg-color,var(--prec-accent)) 45%,transparent);transform:scaleY(1.08);opacity:1;filter:brightness(1.38)}100%{background:var(--prec-seg-color,var(--prec-accent));box-shadow:var(--prec-seg-shadow,inset 0 1px 0 rgba(255,255,255,.28));transform:scaleY(1);opacity:1;filter:brightness(1)}}@keyframes agy-prec-bar-rise{0%{transform:scaleY(0);opacity:.25}100%{transform:scaleY(1);opacity:1}}@keyframes agy-prec-badge-in{0%{opacity:0;transform:translateX(4px)}100%{opacity:1;transform:translateX(0)}}@keyframes agy-prec-live-pulse{0%,100%{opacity:1}50%{opacity:.38}}@media (prefers-reduced-motion:reduce){.agy-ctx-popover[data-card-style=\"precision\"][data-animate=\"true\"],.agy-ctx-prec-card[data-animate=\"true\"],.agy-ctx-prec-animate,.agy-ctx-prec-seg,.agy-ctx-prec-hist-col,.agy-ctx-prec-hist-badge,.agy-ctx-prec-badge-dot{animation:none!important;transition:none!important}}";
    const style = document.createElement('style');
    style.textContent = BASE_AND_OBSIDIAN_CSS + SUBAGENT_THEMES_CSS;
    document.head.append(style);
    const limits = new Map();
    let stopped = false;
    let debounce;
    let customNames = [];
    let namesAt = 0;
    let namesPending = false;
    const visible = (element) => {
        for (let current = element; current; current = current.parentElement) {
            if (current.hidden || current.getAttribute('aria-hidden') === 'true')
                return false;
            const computed = window.getComputedStyle(current);
            if (computed.display === 'none' || computed.visibility === 'hidden')
                return false;
        }
        return true;
    };
    /** Preserve a space between sibling React spans (e.g. `<span>Gemini 4 Neon</span><span>Extra High</span>`). */
    const text = (element) => {
        const parts = [];
        const walk = (node) => {
            if (node.nodeType === 3) {
                const chunk = (node.textContent || '').trim();
                if (chunk)
                    parts.push(chunk);
                return;
            }
            if (node.nodeType === 1) {
                const el = node;
                if (el.tagName === 'SVG' || el.tagName === 'svg')
                    return;
                for (const child of Array.from(el.childNodes))
                    walk(child);
            }
        };
        walk(element);
        return (parts.length ? parts.join(' ') : element.textContent || '')
            .replace(/[▾▲▼◂▸◀▶]/g, '')
            .replace(/\s+/g, ' ')
            .trim();
    };
    const idFrom = (value) => typeof value === 'string' && uuid.test(value) ? value : undefined;
    const composers = () => {
        // Native 2.23 also puts .no-focus-agent-input on the model toolbar itself.
        // A composer must contain an editor; a styling class alone is not an editor.
        const editorSelector = 'textarea, [role="combobox"][contenteditable="true"]';
        const candidates = Array.from(document.querySelectorAll(composerSelector))
            .filter((candidate) => visible(candidate) && (candidate.matches(editorSelector) || candidate.querySelector(editorSelector)));
        return candidates
            .filter((candidate) => !candidates.some((other) => other !== candidate && candidate.contains(other)))
            .sort((a, b) => Number(b.matches(editorSelector)) - Number(a.matches(editorSelector)));
    };
    function conversationIdentity(element) {
        for (const attr of ['data-conversation-id', 'data-cascade-id']) {
            const id = idFrom(element.getAttribute(attr));
            if (id)
                return id;
        }
        const bridged = idFrom(element.closest('[data-agy-conversation-id]')?.getAttribute('data-agy-conversation-id'));
        if (bridged)
            return bridged;
        const rootId = idFrom(document.documentElement.getAttribute('data-agy-conversation-id'));
        if (rootId && document.querySelectorAll('[data-agy-conversation-id]').length <= 1)
            return rootId;
        return undefined;
    }
    function readTarget(composer) {
        if (!composer.isConnected || !visible(composer))
            return undefined;
        let scope = composer;
        let trigger = scope.querySelector(triggerSelector);
        if (composer.matches('[data-lexical-editor], [contenteditable="true"]')) {
            for (let depth = 0; !trigger && depth < 6 && scope.parentElement && scope.parentElement !== document.body; depth++) {
                scope = scope.parentElement;
                const controls = Array.from(scope.querySelectorAll(triggerSelector)).filter(visible);
                if (controls.length > 1)
                    break;
                if (controls.length === 1)
                    trigger = controls[0];
            }
        }
        if (!trigger) {
            trigger = Array.from(scope.querySelectorAll('button, [role="button"]')).find((button) => {
                if (button.hasAttribute('data-agy-context-ring') || !visible(button))
                    return false;
                const name = text(button);
                if (!name || name.length > 120 || /attach|add context|mention|send|submit/i.test(button.getAttribute('aria-label') || ''))
                    return false;
                return customNames.includes(name.toLowerCase()) ||
                    (/\b(gemini|claude|sonnet|opus|haiku|gpt|deepseek|qwen|llama|mistral)\b/i.test(name) &&
                        !!button.querySelector('svg, .codicon-chevron-down'));
            });
        }
        if (!trigger || !visible(trigger))
            return undefined;
        const modelName = text(trigger);
        if (!modelName)
            return undefined;
        let conversationId = conversationIdentity(composer) || conversationIdentity(trigger);
        const panel = composer.closest('[data-testid="conversation-view"], [data-testid="cascade-view"], [data-conversation-id], [data-cascade-id]');
        if (!conversationId && panel)
            conversationId = conversationIdentity(panel);
        if (!conversationId && composers().length === 1) {
            const route = `${window.location.pathname} ${window.location.hash}`;
            conversationId = idFrom(route.match(/(?:\/c\/|\/conversation\/)([a-f0-9-]{36})(?:[/?#\s]|$)/i)?.[1]);
        }
        const inputBox = trigger.closest('[data-testid="agent-input-box"]') || scope;
        return { trigger, scope: inputBox, modelName, conversationId, key: `${conversationId || ''}\n${modelName}` };
    }
    let activePopover;
    let activePopoverState;
    let activeFloatTip;
    const hideFloatTip = () => {
        if (activeFloatTip) {
            activeFloatTip.remove();
            activeFloatTip = undefined;
        }
    };
    const showFloatTip = (anchor, text) => {
        if (!text)
            return;
        if (!activeFloatTip || !activeFloatTip.isConnected) {
            activeFloatTip = document.createElement('div');
            activeFloatTip.className = 'agy-ctx-float-tip';
            document.body.append(activeFloatTip);
        }
        activeFloatTip.textContent = text;
        activeFloatTip.dataset.visible = 'true';
        const ar = anchor.getBoundingClientRect();
        const tr = activeFloatTip.getBoundingClientRect();
        const anchorCenter = ar.left + ar.width / 2;
        const left = Math.max(10, Math.min(window.innerWidth - tr.width - 10, anchorCenter - tr.width / 2));
        const top = Math.max(8, ar.top - tr.height - 8);
        const arrowX = Math.max(12, Math.min(tr.width - 12, anchorCenter - left));
        activeFloatTip.style.left = `${left}px`;
        activeFloatTip.style.top = `${top}px`;
        activeFloatTip.style.setProperty('--tip-arrow-x', `${arrowX}px`);
    };
    let activeToast;
    let toastTimer;
    const seenCompactions = new Map();
    let lastRealtimeToastAt = 0;
    const playCompactChime = () => {
        try {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx)
                return;
            const ctx = new AudioCtx();
            const schedule = () => {
                const now = ctx.currentTime;
                const tone = (freq, start, dur) => {
                    const osc = ctx.createOscillator();
                    const gain = ctx.createGain();
                    osc.type = 'sine';
                    osc.frequency.setValueAtTime(freq, start);
                    gain.gain.setValueAtTime(0.0001, start);
                    gain.gain.exponentialRampToValueAtTime(0.18, start + 0.02);
                    gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
                    osc.connect(gain);
                    gain.connect(ctx.destination);
                    osc.start(start);
                    osc.stop(start + dur);
                };
                tone(587.33, now, 0.16);
                tone(880.0, now + 0.12, 0.26);
                setTimeout(() => { void ctx.close().catch(() => { }); }, 600);
            };
            if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
                void ctx.resume().then(schedule, () => { void ctx.close().catch(() => { }); });
            }
            else {
                schedule();
            }
        }
        catch {
            /* Audio playback unavailable or blocked */
        }
    };
    const showCompactToast = (title, detail, ring) => {
        if (toastTimer)
            clearTimeout(toastTimer);
        activeToast?.remove();
        const toast = document.createElement('div');
        toast.className = 'agy-compact-toast';
        toast.setAttribute('role', 'status');
        toast.setAttribute('aria-live', 'polite');
        toast.innerHTML =
            `<div class="agy-compact-toast-title"><span>●</span><span>${escapeHtml(title)}</span></div>` +
                `<div class="agy-compact-toast-sub">${escapeHtml(detail)}</div>`;
        toast.addEventListener('click', () => {
            toast.remove();
            if (activeToast === toast)
                activeToast = undefined;
        });
        document.body.append(toast);
        activeToast = toast;
        toastTimer = setTimeout(() => {
            toast.remove();
            if (activeToast === toast)
                activeToast = undefined;
        }, 8000);
        if (ring && ring.isConnected) {
            ring.dataset.agyCompacted = '1';
            setTimeout(() => {
                if (ring.isConnected)
                    delete ring.dataset.agyCompacted;
            }, 3000);
        }
        playCompactChime();
    };
    const onRealtimeCompaction = (_event, info) => {
        if (stopped)
            return;
        lastRealtimeToastAt = Date.now();
        const matchingState = info?.conversationId
            ? Array.from(states.values()).find((s) => s.target.conversationId === info.conversationId)
            : Array.from(states.values())[0];
        const modelLabel = info?.modelName ? ` (${info.modelName})` : '';
        showCompactToast('Auto-compacting context', `Summarizing earlier messages${modelLabel} to free context space.`, matchingState?.ring);
        for (const delay of [1500, 4500, 9000]) {
            setTimeout(() => {
                if (!stopped)
                    refresh(true);
            }, delay);
        }
    };
    if (typeof electron_1.ipcRenderer.on === 'function') {
        electron_1.ipcRenderer.on('agy:compaction-event', onRealtimeCompaction);
    }
    const formatCompactTokens = (value) => {
        if (value >= 1000000)
            return `${(value / 1000000).toFixed(1)}M`;
        if (value >= 1000)
            return `${(value / 1000).toFixed(value >= 100000 ? 0 : 1)}K`;
        return String(value);
    };
    const formatLatency = (ms) => (ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(2)}s`);
    const formatSpeed = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0
        ? `${value >= 999.95 ? `${(value / 1000).toFixed(1)}k` : String(Math.round(value))} t/s`
        : '';
    const escapeHtml = (value) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const usageAccent = (fraction, nearCompact) => {
        if (nearCompact || fraction >= 0.85)
            return '#f87171';
        if (fraction >= 0.6)
            return '#fbbf24';
        return '#35D6A0';
    };
    const cancelAnimations = () => {
        for (const id of activeAnimRafs) {
            if (typeof cancelAnimationFrame === 'function')
                cancelAnimationFrame(id);
        }
        activeAnimRafs = [];
    };
    const cancelHideTimer = () => {
        if (hidePopoverTimer) {
            clearTimeout(hidePopoverTimer);
            hidePopoverTimer = undefined;
        }
    };
    const hidePopover = () => {
        cancelHideTimer();
        cancelAnimations();
        hideFloatTip();
        if (cacheClockTimer !== undefined) {
            clearTimeout(cacheClockTimer);
            cacheClockTimer = undefined;
        }
        activePopover?.remove();
        activePopover = undefined;
        activePopoverState = undefined;
        settingsOpen = false;
        popoverPinned = false;
        hideSettingsOnLeave = false;
    };
    const scheduleHidePopover = (ms = 200) => {
        cancelHideTimer();
        hidePopoverTimer = setTimeout(() => {
            hidePopoverTimer = undefined;
            if (!popoverPinned && !settingsOpen)
                hidePopover();
        }, ms);
    };
    const fmtUsd = (value) => {
        if (!Number.isFinite(value) || value <= 0)
            return '$0.00';
        if (value >= 100)
            return `$${value.toFixed(0)}`;
        if (value >= 1)
            return `$${value.toFixed(2)}`;
        return `$${value.toFixed(4)}`;
    };
    const buildViewModel = (state) => {
        const { usage, target } = state;
        const limit = usage?.maxTokens;
        const actual = usage?.source === 'actual' && typeof usage.actualTokens === 'number' && Number.isFinite(usage.actualTokens);
        const known = actual || (typeof usage?.currentTokens === 'number' && Number.isFinite(usage.currentTokens));
        const count = actual ? usage.actualTokens : known ? usage.currentTokens : 0;
        const rawFraction = known && limit ? Math.max(0, count / limit) : 0;
        const fraction = Math.min(1, rawFraction);
        const rawPct = rawFraction * 100;
        const pct = Math.min(100, rawPct);
        const pctText = rawPct.toFixed(1);
        const untilCompact = usage?.tokensUntilCompaction;
        const nearCompact = typeof untilCompact === 'number' && untilCompact <= 0;
        const level = !known || !limit
            ? 'muted'
            : nearCompact || fraction >= 0.85
                ? 'danger'
                : fraction >= 0.6
                    ? 'warn'
                    : 'ok';
        const accent = level === 'danger' ? '#F87171' : level === 'warn' ? '#F59E0B' : level === 'ok' ? '#35D6A0' : '#94A3B8';
        const accentDark = level === 'danger' ? '#EF4444' : level === 'warn' ? '#D97706' : level === 'ok' ? '#23C18E' : '#64748B';
        const accentGlow = level === 'danger' ? 'rgba(248,113,113,.42)' : level === 'warn' ? 'rgba(245,158,11,.40)' : level === 'ok' ? 'rgba(53,214,160,.45)' : 'rgba(148,163,184,.25)';
        const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v.toLocaleString('en-US') : '—');
        const cnum = (v) => (typeof v === 'number' && Number.isFinite(v) ? formatCompactTokens(v) : '—');
        const compactPct = usage?.compactionThresholdPercent ?? 80;
        const hasCustomCompact = typeof untilCompact === 'number';
        let compactLabel = 'Auto-compact';
        let compactVal = usage?.compactionSource === 'ide' ? 'Automatic (Antigravity)' : 'IDE default';
        let compactSub = usage?.compactionSource === 'ide' ? 'Antigravity' : '~50K new tok';
        let compactColor = '#EDF1F8';
        if (hasCustomCompact) {
            compactLabel = `Auto-compact (${compactPct}%)`;
            if (untilCompact > 0) {
                compactVal = `${cnum(untilCompact)} left${typeof usage?.turnsUntilCompaction === 'number' ? ` · ~${usage.turnsUntilCompaction} turns` : ''}`;
                compactSub = typeof usage?.turnsUntilCompaction === 'number' ? `~${usage.turnsUntilCompaction} turns` : 'Remaining';
                compactColor = accent;
            }
            else {
                compactVal = 'Ready on next turn';
                compactSub = 'Threshold hit';
                compactColor = '#F87171';
            }
        }
        const compactFillPct = Math.min(100, compactPct > 0 ? (pct / compactPct) * 100 : pct);
        const chatTokens = typeof usage?.currentTokens === 'number' ? usage.currentTokens : undefined;
        const overheadTokens = typeof usage?.overheadTokens === 'number' ? usage.overheadTokens : undefined;
        const systemTokens = typeof usage?.systemTokens === 'number' && usage.systemTokens > 0 ? usage.systemTokens : undefined;
        const toolTokens = typeof usage?.toolTokens === 'number' && usage.toolTokens > 0 ? usage.toolTokens : undefined;
        let chatPct = 0;
        let overheadPct = 0;
        if (known && limit && limit > 0) {
            if (actual && chatTokens !== undefined && overheadTokens !== undefined && chatTokens + overheadTokens > 0) {
                const totalRatio = Math.min(100, rawPct);
                const sum = chatTokens + overheadTokens;
                chatPct = Number(((chatTokens / sum) * totalRatio).toFixed(1));
                overheadPct = Number(Math.max(0, totalRatio - chatPct).toFixed(1));
            }
            else {
                chatPct = Number(Math.min(100, rawPct).toFixed(1));
            }
        }
        const cachePct = actual && typeof usage?.actualCachedTokens === 'number' && count > 0
            ? Math.round((usage.actualCachedTokens / count) * 100)
            : undefined;
        const effectiveCachePct = cachePct ?? usage?.regimeCacheHitPct;
        const cacheColor = effectiveCachePct === undefined
            ? '#EDF1F8'
            : effectiveCachePct >= 70
                ? '#34D399'
                : effectiveCachePct >= 40
                    ? '#F59E0B'
                    : '#F87171';
        const fmtCacheLeft = (warmUntilMs, nowMs) => {
            const remSec = Math.floor((warmUntilMs - nowMs) / 1000);
            if (remSec < 60)
                return '<1m';
            const totalMin = Math.floor(remSec / 60);
            const hrs = Math.floor(totalMin / 60);
            const mins = totalMin % 60;
            return hrs > 0 && mins > 0 ? `${hrs}h ${mins}m` : hrs > 0 ? `${hrs}h` : `${mins}m`;
        };
        const fmtUntilClock = (warmUntilMs) => {
            try {
                return new Date(warmUntilMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true });
            }
            catch {
                return '';
            }
        };
        const nowMs = Date.now();
        let cacheWarmUntilMs;
        if (typeof usage?.promptCacheWarmUntil === 'number' && Number.isFinite(usage.promptCacheWarmUntil)) {
            cacheWarmUntilMs = usage.promptCacheWarmUntil;
        }
        else if (usage?.cacheState === 'warm' && typeof usage.cacheWarmRemainingMs === 'number' && usage.cacheWarmRemainingMs > 0) {
            cacheWarmUntilMs = nowMs + usage.cacheWarmRemainingMs;
        }
        else if (usage?.cacheState === 'cold') {
            cacheWarmUntilMs = 0;
        }
        const cacheLive = cacheWarmUntilMs !== undefined ? nowMs < cacheWarmUntilMs : undefined;
        const cachePillLabel = cacheLive === true && cacheWarmUntilMs !== undefined
            ? `Cache live · ${fmtCacheLeft(cacheWarmUntilMs, nowMs)}`
            : cacheLive === false
                ? 'Cache cold'
                : undefined;
        const cachePillTooltip = cacheLive === true && cacheWarmUntilMs !== undefined
            ? `Prompt cache is live until ${fmtUntilClock(cacheWarmUntilMs)} — your next message reuses it, so it costs less and starts faster`
            : cacheLive === false
                ? 'Prompt cache is cold — your next message re-processes the whole prompt at full price'
                : undefined;
        const cacheTooltip = [
            'Prompt cache hit rate this session — cached tokens cost less, so higher is cheaper',
            actual
                ? `${cnum(usage?.actualInputTokens)} new · ${cnum(usage?.actualCachedTokens)} cached${cachePct === undefined ? '' : ` (${cachePct}%)`}`
                : '',
            typeof usage?.regimeCacheHitPct === 'number' ? `Regime avg: ${usage.regimeCacheHitPct}%` : '',
        ]
            .filter(Boolean)
            .join(' · ');
        const speedText = formatSpeed(usage?.tokensPerSecond) || '—';
        const ttftText = typeof usage?.ttftMs === 'number' ? `${formatLatency(usage.ttftMs)} TTFT` : '—';
        const sparkValues = usage?.speedHistory && usage.speedHistory.length >= 2
            ? usage.speedHistory
            : typeof usage?.tokensPerSecond === 'number' && usage.tokensPerSecond > 0
                ? [usage.tokensPerSecond * 0.92, usage.tokensPerSecond]
                : [];
        const rawHist = usage?.turnHistory && usage.turnHistory.length > 0 ? usage.turnHistory : known && count > 0 ? [count] : [];
        const rawHistTimes = usage?.turnHistoryTimes && usage.turnHistoryTimes.length === rawHist.length
            ? usage.turnHistoryTimes
            : rawHist.map(() => 0);
        const histCap = limit && limit > 0 ? limit : Math.max(1, ...rawHist);
        const barLimit = cardSettings.historyBars;
        const historyTokens = rawHist.slice(-barLimit);
        const historyTimes = rawHistTimes.slice(-barLimit);
        const historyPcts = historyTokens.map((t) => Number(Math.min(100, Math.max(0.5, (t / histCap) * 100)).toFixed(1)));
        const limitSourceLabel = usage?.limitSource === 'configured'
            ? 'Configured custom model limit'
            : usage?.limitSource === 'native-catalog'
                ? 'Native Antigravity model catalog'
                : usage?.limitSource === 'public-catalog'
                    ? 'Public model catalog'
                    : 'Model limit unknown';
        const sessionIn = (usage?.sessionInputTokens ?? 0) + (usage?.sessionCachedTokens ?? 0);
        const sessionOut = usage?.sessionOutputTokens ?? 0;
        const tokenCost = usage?.tokenCost;
        const costSessionText = tokenCost ? fmtUsd(tokenCost.sessionCostUsd) : undefined;
        const costSavedText = tokenCost && tokenCost.cacheSavedUsd > 0 ? fmtUsd(tokenCost.cacheSavedUsd) : undefined;
        const costLastText = tokenCost && typeof tokenCost.lastTurnCostUsd === 'number' ? fmtUsd(tokenCost.lastTurnCostUsd) : undefined;
        const costLineText = costSessionText
            ? `${costSessionText}${costSavedText ? ` · saved ${costSavedText}` : ''}`
            : undefined;
        const costTitle = tokenCost
            ? `List-price equivalent (${tokenCost.modelKey})${costLastText ? ` · Last turn: ${costLastText}` : ''}`
            : undefined;
        return {
            modelName: target.modelName,
            badge: actual ? 'Live' : known ? 'Estimate' : 'Unavailable',
            badgeSource: actual ? 'actual' : known ? 'estimated' : 'unavailable',
            actual,
            known,
            limit,
            limitSourceLabel,
            count,
            rawPct,
            pct,
            pctText,
            fraction,
            nearCompact,
            level,
            accent,
            accentDark,
            accentGlow,
            usedText: known ? `${actual ? '' : '~'}${num(count)}` : 'Unavailable',
            maxText: limit ? num(limit) : '—',
            freeText: limit && known ? `${cnum(Math.max(0, limit - count))} free` : '—',
            compactPct,
            hasCustomCompact,
            compactLabel,
            compactVal,
            compactSub,
            compactColor,
            compactFillPct,
            chatTokens,
            chatText: chatTokens !== undefined ? `~${cnum(chatTokens)}` : '—',
            chatPct,
            overheadTokens,
            overheadText: systemTokens !== undefined && toolTokens !== undefined
                ? `~${cnum(systemTokens)} sys · ~${cnum(toolTokens)} tools`
                : overheadTokens !== undefined
                    ? cnum(overheadTokens)
                    : '—',
            overheadSplitHtml: systemTokens !== undefined && toolTokens !== undefined
                ? `${countSpan(systemTokens, 'compact', `~${cnum(systemTokens)}`, { prefix: '~' })} sys · ${countSpan(toolTokens, 'compact', `~${cnum(toolTokens)}`, { prefix: '~' })} tools`
                : undefined,
            overheadPct,
            speedNum: typeof usage?.tokensPerSecond === 'number' && usage.tokensPerSecond > 0 ? Math.round(usage.tokensPerSecond) : undefined,
            speedText,
            ttftText,
            sparkValues,
            cacheNewText: actual ? cnum(usage?.actualInputTokens) : '—',
            cacheHitText: actual ? cnum(usage?.actualCachedTokens) : '—',
            cachePct,
            cacheColor,
            cacheLive,
            cachePillLabel,
            cachePillTooltip,
            cacheWarmUntilMs,
            cacheTooltip,
            cacheLineText: actual
                ? `${cnum(usage?.actualInputTokens)} new · ${cnum(usage?.actualCachedTokens)} cached${cachePct === undefined ? '' : ` (${cachePct}%)`}`
                : '—',
            replyText: actual ? cnum(usage?.actualOutputTokens) : '—',
            sessionInText: sessionIn > 0 ? cnum(sessionIn) : '—',
            sessionOutText: sessionOut > 0 ? cnum(sessionOut) : '—',
            sessionLineText: actual && (typeof usage?.sessionInputTokens === 'number' || typeof usage?.sessionOutputTokens === 'number')
                ? `${cnum(sessionIn)} in · ${cnum(sessionOut)} out`
                : '—',
            turns: usage?.turns ?? 0,
            compactions: usage?.compactions ?? 0,
            turnsText: `${num(usage?.turns ?? 0)} · ${num(usage?.compactions ?? 0)}`,
            cacheNewNum: actual ? usage?.actualInputTokens : undefined,
            cacheHitNum: actual ? usage?.actualCachedTokens : undefined,
            replyNum: actual ? usage?.actualOutputTokens : undefined,
            sessionInNum: sessionIn > 0 ? sessionIn : undefined,
            sessionOutNum: sessionOut > 0 ? sessionOut : undefined,
            ttftMsNum: typeof usage?.ttftMs === 'number' && usage.ttftMs > 0 ? usage.ttftMs : undefined,
            freeNum: limit && known ? Math.max(0, limit - count) : undefined,
            untilCompactNum: typeof untilCompact === 'number' && untilCompact > 0 ? untilCompact : undefined,
            historyPcts,
            historyTokens,
            historyTimes,
            costSessionText,
            costSavedText,
            costLastText,
            costLineText,
            costTitle,
            footerNote: `${!target.conversationId ? 'Open conversation could not be identified. ' : ''}${!limit ? 'Click pill to look up model limit.' : ''}`.trim(),
        };
    };
    const countSpan = (value, fmt, finalText, opts) => {
        const clsAttr = opts?.cls ? ` class="${opts.cls}"` : '';
        if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
            return `<span${clsAttr}>${escapeHtml(finalText)}</span>`;
        }
        const pfx = opts?.prefix ? ` data-count-prefix="${escapeHtml(opts.prefix)}"` : '';
        const sfx = opts?.suffix ? ` data-count-suffix="${escapeHtml(opts.suffix)}"` : '';
        const dec = opts?.decimals !== undefined ? ` data-count-decimals="${opts.decimals}"` : '';
        const safeFinal = escapeHtml(finalText);
        return (`<span class="agy-ctx-num-slot${opts?.cls ? ` ${opts.cls}` : ''}" data-count-final="${safeFinal}">` +
            `<span class="agy-ctx-num-live" data-count-to="${value}" data-count-fmt="${fmt}"${pfx}${sfx}${dec} data-count-final="${safeFinal}">${safeFinal}</span>` +
            `</span>`);
    };
    const animCacheHtml = (vm) => {
        if (!vm.actual)
            return '—';
        const newSpan = countSpan(vm.cacheNewNum, 'compact', vm.cacheNewText);
        const hitSpan = countSpan(vm.cacheHitNum, 'compact', vm.cacheHitText);
        const pctPart = vm.cachePct !== undefined
            ? ` <span style="color:${vm.cacheColor};font-weight:600">(${countSpan(vm.cachePct, 'int', `${vm.cachePct}%`, { suffix: '%' })})</span>`
            : '';
        return `${newSpan} new · ${hitSpan} cached${pctPart}`;
    };
    const animSpeedHtml = (vm) => {
        const sp = countSpan(vm.speedNum, 'speed', vm.speedText);
        if (vm.ttftText === '—')
            return sp;
        return `${sp} · ${countSpan(vm.ttftMsNum, 'latency', vm.ttftText, { suffix: ' TTFT' })}`;
    };
    const animSessionHtml = (vm) => {
        if (vm.sessionLineText === '—')
            return '—';
        return `${countSpan(vm.sessionInNum, 'compact', vm.sessionInText)} in · ${countSpan(vm.sessionOutNum, 'compact', vm.sessionOutText)} out`;
    };
    const animTurnsHtml = (vm) => `${countSpan(vm.turns, 'comma', vm.turns.toLocaleString('en-US'))} · ${countSpan(vm.compactions, 'comma', vm.compactions.toLocaleString('en-US'))}`;
    const animCompactHtml = (vm, short = false) => {
        if (!vm.hasCustomCompact || vm.untilCompactNum === undefined) {
            const label = short && vm.compactVal === 'Automatic (Antigravity)' ? 'Automatic' : vm.compactVal;
            return escapeHtml(label);
        }
        const suffix = vm.compactVal.slice(formatCompactTokens(vm.untilCompactNum).length);
        return `${countSpan(vm.untilCompactNum, 'compact', formatCompactTokens(vm.untilCompactNum))}${escapeHtml(suffix)}`;
    };
    const GEAR_SVG = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<circle cx="8" cy="8" r="2.2"/><path d="M12.9 9.7a1.1 1.1 0 0 0 .22 1.21l.04.04a1.33 1.33 0 1 1-1.88 1.88l-.04-.04a1.1 1.1 0 0 0-1.21-.22 1.1 1.1 0 0 0-.67 1.01v.11a1.33 1.33 0 1 1-2.67 0v-.06a1.1 1.1 0 0 0-.72-1.01 1.1 1.1 0 0 0-1.21.22l-.04.04a1.33 1.33 0 1 1-1.88-1.88l.04-.04a1.1 1.1 0 0 0 .22-1.21 1.1 1.1 0 0 0-1.01-.67h-.11a1.33 1.33 0 1 1 0-2.67h.06a1.1 1.1 0 0 0 1.01-.72 1.1 1.1 0 0 0-.22-1.21l-.04-.04a1.33 1.33 0 1 1 1.88-1.88l.04.04a1.1 1.1 0 0 0 1.21.22h.05a1.1 1.1 0 0 0 .67-1.01v-.11a1.33 1.33 0 1 1 2.67 0v.06a1.1 1.1 0 0 0 .67 1.01 1.1 1.1 0 0 0 1.21-.22l.04-.04a1.33 1.33 0 1 1 1.88 1.88l-.04.04a1.1 1.1 0 0 0-.22 1.21v.05a1.1 1.1 0 0 0 1.01.67h.11a1.33 1.33 0 1 1 0 2.67h-.06a1.1 1.1 0 0 0-1.01.67z"/></svg>';
    const FLAME_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>';
    const SNOWFLAKE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<line x1="2" y1="12" x2="22" y2="12"/><line x1="12" y1="2" x2="12" y2="22"/>' +
        '<path d="m20 16-4-4 4-4"/><path d="m4 8 4 4-4 4"/><path d="m16 4-4 4-4-4"/><path d="m8 20 4-4 4 4"/></svg>';
    const renderCacheStatusBadge = (vm, compact = false) => {
        if (vm.cacheLive === undefined || !vm.cachePillLabel)
            return '';
        const stateAttr = vm.cacheLive ? 'live' : 'cold';
        const icon = vm.cacheLive ? FLAME_SVG : SNOWFLAKE_SVG;
        const text = compact
            ? vm.cacheLive
                ? vm.cachePillLabel.replace(/^Cache live · /, '')
                : 'Cold'
            : vm.cachePillLabel;
        return (`<span class="agy-ctx-cache-pill" data-cache-state="${stateAttr}">` +
            `${icon}<span>${escapeHtml(text)}</span>` +
            (vm.cachePillTooltip ? `<span class="agy-ctx-cache-tip">${escapeHtml(vm.cachePillTooltip)}</span>` : '') +
            `</span>`);
    };
    const buildSparkSvg = (points, color, w = 42, h = 15, cls = 'agy-ctx-obs-spark') => {
        if (!cardSettings.showSparkline || points.length < 2)
            return '';
        const min = Math.min(...points) * 0.86;
        const max = Math.max(...points) * 1.06 || 1;
        const coords = points.map((v, i) => [
            1 + (i / (points.length - 1)) * (w - 2),
            h - 2 - ((v - min) / (max - min || 1)) * (h - 4),
        ]);
        const line = coords.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
        const area = `${line} L${(w - 1).toFixed(1)},${h} L1,${h} Z`;
        return (`<svg class="${cls}" viewBox="0 0 ${w} ${h}" aria-hidden="true">` +
            `<path d="${area}" fill="${color}" fill-opacity="0.22"/>` +
            `<path d="${line}" data-target-path-len="${w + h}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>` +
            `</svg>`);
    };
    /* ── Card #1: Obsidian Ring (Reference Design) ──────────────────────────── */
    const renderObsidianCard = (vm) => {
        const circ = 207.345;
        const targetOffset = Number((circ * (1 - vm.fraction)).toFixed(2));
        const barWidth = `${(vm.fraction * 100).toFixed(1)}%`;
        const fmtHistTime = (ms) => {
            if (!ms || !Number.isFinite(ms) || ms <= 0)
                return '';
            try {
                return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true });
            }
            catch {
                return '';
            }
        };
        const fmtHistLabel = (turnNum, tok, pct, ms) => {
            const tStr = fmtHistTime(ms);
            return `T${turnNum} · ${formatCompactTokens(tok)} (${pct.toFixed(1)}%)${tStr ? ` · ${tStr}` : ''}`;
        };
        const histBars = (() => {
            if (!cardSettings.showHistory || !vm.historyPcts.length)
                return '';
            const targetBars = cardSettings.historyBars;
            const padCount = Math.max(0, targetBars - vm.historyPcts.length);
            const padded = padCount > 0 ? [...Array(padCount).fill(0), ...vm.historyPcts] : vm.historyPcts;
            const paddedToks = padCount > 0 ? [...Array(padCount).fill(0), ...vm.historyTokens] : vm.historyTokens;
            const paddedTimes = padCount > 0 ? [...Array(padCount).fill(0), ...vm.historyTimes] : vm.historyTimes;
            const firstTurnNum = Math.max(1, (vm.turns || vm.historyTokens.length) - vm.historyTokens.length + 1);
            const maxH = Math.max(25, ...padded);
            const lastIdx = padded.length - 1;
            const cols = padded
                .map((val, idx) => {
                const px = val > 0 ? Math.max(3, Math.round((val / maxH) * 22)) : 3;
                const dist = lastIdx - idx;
                const bg = idx === lastIdx
                    ? `linear-gradient(180deg,#9AF5D6,${vm.accent})`
                    : val === 0
                        ? '#1A1F2E'
                        : dist <= 4
                            ? vm.accent
                            : dist <= 8
                                ? '#334155'
                                : '#1F2536';
                const op = idx === lastIdx ? 1 : val === 0 ? 0.35 : dist <= 4 ? Math.max(0.32, 0.86 - dist * 0.14) : 0.72;
                const glow = idx === lastIdx ? `;box-shadow:0 0 9px ${vm.accentGlow}` : '';
                const histIdx = idx - padCount;
                const turnNum = histIdx >= 0 ? firstTurnNum + histIdx : 0;
                const tok = paddedToks[idx] || 0;
                const tipLabel = val <= 0 ? 'No turn' : fmtHistLabel(turnNum, tok, val, paddedTimes[idx]);
                return (`<div class="agy-ctx-obs-bar-col" data-hist-pct="${val.toFixed(1)}" data-hist-label="${escapeHtml(tipLabel)}" data-hist-idx="${idx}" data-hist-total="${padded.length}">` +
                    `<div class="agy-ctx-obs-bar-stick" data-target-height="${px}px" style="--obs-i:${idx};height:${px}px;background:${bg};opacity:${op}${glow}"></div></div>`);
            })
                .join('');
            const tipLeft = Math.max(22, Math.min(78, ((lastIdx + 0.5) / padded.length) * 100));
            const lastTurnNum = Math.max(1, firstTurnNum + vm.historyTokens.length - 1);
            const lastTok = vm.historyTokens[vm.historyTokens.length - 1] || vm.count;
            const lastTime = fmtHistTime(vm.historyTimes[vm.historyTimes.length - 1]);
            return (`<div class="agy-ctx-obs-hist">` +
                `<div class="agy-ctx-obs-hist-tip" style="left:${tipLeft.toFixed(1)}%">T${lastTurnNum} · ${escapeHtml(formatCompactTokens(lastTok))} (${countSpan(vm.rawPct, 'float', `${vm.pctText}%`, { decimals: 1, suffix: '%' })})${lastTime ? ` · ${escapeHtml(lastTime)}` : ''}</div>` +
                `<div class="agy-ctx-obs-bars">${cols}</div></div>`);
        })();
        const perfRows = (vm.speedText !== '—'
            ? `<div class="agy-ctx-obs-row"><span class="agy-ctx-obs-row-l"><span class="agy-ctx-obs-ico" style="color:#35D6A0"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 14l4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/></svg></span><span>Speed</span></span>` +
                `<span class="agy-ctx-obs-row-v"><span>${animSpeedHtml(vm)}</span>${buildSparkSvg(vm.sparkValues, vm.accent)}</span></div>`
            : '') +
            (vm.actual
                ? `<div class="agy-ctx-obs-row" title="${escapeHtml(vm.cacheTooltip)}"><span class="agy-ctx-obs-row-l"><span class="agy-ctx-obs-ico" style="color:#6366F1"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.66 4.03 3 9 3s9-1.34 9-3V5"/><path d="M3 12c0 1.66 4.03 3 9 3s9-1.34 9-3"/></svg></span><span>Prompt cache</span></span>` +
                    `<span class="agy-ctx-obs-row-v">${animCacheHtml(vm)}</span></div>` +
                    (vm.cacheLive !== undefined
                        ? `<div class="agy-ctx-obs-row"><span class="agy-ctx-obs-row-l"><span class="agy-ctx-obs-ico" style="color:${vm.cacheLive ? '#FB923C' : '#38BDF8'}">${vm.cacheLive ? FLAME_SVG.replace('<svg ', '<svg width="13" height="13" ') : SNOWFLAKE_SVG.replace('<svg ', '<svg width="13" height="13" ')}</span><span>Cache status</span></span><span class="agy-ctx-obs-row-v">${renderCacheStatusBadge(vm)}</span></div>`
                        : '') +
                    `<div class="agy-ctx-obs-row"><span class="agy-ctx-obs-row-l"><span class="agy-ctx-obs-ico" style="color:#38BDF8"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg></span><span>Last reply</span></span>` +
                    `<span class="agy-ctx-obs-row-v">${countSpan(vm.replyNum, 'compact', vm.replyText)}</span></div>`
                : '');
        const costRow = cardSettings.showCost && vm.costLineText
            ? `<div class="agy-ctx-obs-row" title="${escapeHtml(vm.costTitle || '')}"><span class="agy-ctx-obs-row-l"><span class="agy-ctx-obs-ico" style="color:#34D399"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 2v20"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg></span><span>Token cost</span></span><span class="agy-ctx-obs-row-v">${escapeHtml(vm.costLineText)}</span></div>`
            : '';
        const hasSessionRows = cardSettings.showSession && vm.actual && vm.sessionLineText !== '—';
        const sessionCard = hasSessionRows || costRow
            ? `<div class="agy-ctx-obs-sec is-session">` +
                (hasSessionRows
                    ? `<div class="agy-ctx-obs-row"><span class="agy-ctx-obs-row-l"><span class="agy-ctx-obs-ico" style="color:#94A3B8"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/></svg></span><span>Session total</span></span><span class="agy-ctx-obs-row-v">${animSessionHtml(vm)}</span></div>` +
                        `<div class="agy-ctx-obs-row"><span class="agy-ctx-obs-row-l"><span class="agy-ctx-obs-ico" style="color:#64748B"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="6 9 12 15 18 9"/></svg></span><span>Turns · Compactions</span></span><span class="agy-ctx-obs-row-v">${animTurnsHtml(vm)}</span></div>`
                    : '') +
                costRow +
                `</div>`
            : '';
        const usedAnim = vm.known
            ? countSpan(vm.count, 'comma', vm.usedText, { prefix: vm.actual ? '' : '~', cls: 'agy-ctx-obs-used' })
            : `<span class="agy-ctx-obs-used">${escapeHtml(vm.usedText)}</span>`;
        return (`<div class="agy-ctx-obs-head">` +
            `<div class="agy-ctx-obs-title-wrap">` +
            `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true" style="flex-shrink:0"><path d="M12 2L14.6 9.4L22 12L14.6 14.6L12 22L9.4 14.6L2 12L9.4 9.4L12 2Z" fill="#38BDF8"/></svg>` +
            `<span class="agy-ctx-obs-model">${escapeHtml(vm.modelName)}</span>` +
            `</div>` +
            `<div class="agy-ctx-obs-right">` +
            `<span class="agy-ctx-obs-badge" data-source="${vm.badgeSource}"><span class="agy-ctx-obs-dot"></span>${vm.badge}</span>` +
            `<button type="button" class="agy-ctx-gear-btn agy-ctx-obs-icon-btn" data-agy-action="settings" aria-label="Customize context card" title="Card settings">${GEAR_SVG}</button>` +
            `<button type="button" class="agy-ctx-obs-icon-btn agy-ctx-obs-collapse-btn" data-agy-action="collapse" aria-label="Toggle details" title="Collapse"><svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 6l4 4 4-4"/></svg></button>` +
            `</div></div>` +
            `<div class="agy-ctx-obs-hero">` +
            `<div class="agy-ctx-obs-ring-wrap">` +
            `<svg class="agy-ctx-obs-ring-svg" viewBox="0 0 80 80" aria-hidden="true">` +
            `<circle class="agy-ctx-obs-ring-track" cx="40" cy="40" r="33"/>` +
            `<circle class="agy-ctx-obs-ring-fill" cx="40" cy="40" r="33" stroke="${vm.accent}" stroke-dasharray="${circ}" stroke-dashoffset="${targetOffset}" data-start-offset="${circ}" data-target-offset="${targetOffset}" style="filter:drop-shadow(0 0 6px ${vm.accentGlow})"/>` +
            `</svg>` +
            `<div class="agy-ctx-obs-ring-center">${countSpan(vm.known && vm.limit ? vm.rawPct : undefined, 'float', vm.known && vm.limit ? `${vm.pctText}%` : '—', { decimals: 1, suffix: '%', cls: 'agy-ctx-obs-ring-pct' })}<span class="agy-ctx-obs-ring-sub">Used</span></div>` +
            `</div>` +
            `<div class="agy-ctx-obs-vdiv"></div>` +
            `<div class="agy-ctx-obs-win-col">` +
            `<div class="agy-ctx-obs-win-label"><span>Context Window</span><span class="agy-ctx-obs-info" title="${escapeHtml(vm.limitSourceLabel)}">i</span></div>` +
            `<div class="agy-ctx-obs-tokens">` +
            (vm.known && vm.limit
                ? `${usedAnim}<span class="agy-ctx-obs-sep">/</span><span class="agy-ctx-obs-max">${escapeHtml(vm.maxText)}</span><span class="agy-ctx-obs-dim" style="font-size:11px">(${countSpan(vm.rawPct, 'float', `${vm.pctText}%`, { decimals: 1, suffix: '%' })})</span>`
                : `${usedAnim}${vm.known ? '<span class="agy-ctx-obs-max"> tokens</span>' : ''}`) +
            `</div>` +
            (vm.limit
                ? `<div class="agy-ctx-obs-bar-track"><div class="agy-ctx-obs-bar-fill agy-ctx-pop-fill" data-target-width="${barWidth}" style="width:${barWidth};background:linear-gradient(90deg,${vm.accentDark},${vm.accent});box-shadow:0 0 10px ${vm.accentGlow}"></div></div>`
                : '') +
            `</div></div>` +
            `<div class="agy-ctx-obs-body">` +
            `<div class="agy-ctx-obs-sec">` +
            `<div class="agy-ctx-obs-row"><span class="agy-ctx-obs-row-l"><span class="agy-ctx-obs-ico" style="color:#38BDF8"><svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M13 2L4 14h6l-1 8 9-12h-6l1-8z"/></svg></span><span>${escapeHtml(vm.compactLabel)}</span></span><span class="agy-ctx-obs-row-v" style="color:${vm.compactColor}">${animCompactHtml(vm)}</span></div>` +
            (vm.actual && vm.chatTokens !== undefined
                ? `<div class="agy-ctx-obs-row"><span class="agy-ctx-obs-row-l"><span class="agy-ctx-obs-ico" style="color:#818CF8"><svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M20 2H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h4l4 3 4-3h4a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2z"/></svg></span><span>Chat messages</span></span><span class="agy-ctx-obs-row-v">${countSpan(vm.chatTokens, 'compact', vm.chatText, { prefix: '~' })}</span></div>`
                : '') +
            (vm.actual && vm.overheadTokens !== undefined
                ? `<div class="agy-ctx-obs-row"><span class="agy-ctx-obs-row-l"><span class="agy-ctx-obs-ico" style="color:#F59E0B"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg></span><span>System · Tools</span></span><span class="agy-ctx-obs-row-v">${vm.overheadSplitHtml ?? countSpan(vm.overheadTokens, 'compact', vm.overheadText)}</span></div>`
                : '') +
            `</div>` +
            (perfRows ? `<div class="agy-ctx-obs-sec">${perfRows}</div>` : '') +
            sessionCard +
            histBars +
            `</div>` +
            (vm.footerNote ? `<div class="agy-ctx-obs-note">${escapeHtml(vm.footerNote)}</div>` : ''));
    };
    const fmtHistTimeShort = (ms) => {
        if (!ms || !Number.isFinite(ms) || ms <= 0)
            return '';
        try {
            return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true });
        }
        catch {
            return '';
        }
    };
    const fmtTurnTip = (turnNum, tok, pct, ms) => {
        const tStr = fmtHistTimeShort(ms);
        return `T${turnNum} · ${formatCompactTokens(tok)} (${pct.toFixed(1)}%)${tStr ? ` · ${tStr}` : ''}`;
    };
    /* ── Card #2: Cockpit HUD ───────────────────────────────────────────────── */
    const renderHudCard = (vm) => {
        const arcLen = 188.5;
        const targetOffset = Number((arcLen * (1 - vm.fraction)).toFixed(2));
        const hudBarCount = cardSettings.historyBars;
        const padHud = Math.max(0, hudBarCount - vm.historyPcts.length);
        const firstHudTurn = Math.max(1, (vm.turns || vm.historyTokens.length) - vm.historyTokens.length + 1);
        const padded = Array.from({ length: hudBarCount }, (_, i) => {
            const idx = i - padHud;
            return idx >= 0 ? vm.historyPcts[idx] : -1;
        });
        const ledBars = padded
            .map((val, i) => {
            if (val < 0)
                return `<span class="agy-ctx-hud-led" style="--led-i:${i};--led-h:14%;--led-alpha:0.25" data-level="empty" data-hist-label="No turn" data-hist-idx="${i}" data-hist-total="${hudBarCount}"></span>`;
            const idx = i - padHud;
            const lvl = val >= 85 ? 'crit' : val >= 60 ? 'warn' : 'low';
            const cur = i === hudBarCount - 1 ? ' data-current="true"' : '';
            const tip = fmtTurnTip(firstHudTurn + idx, vm.historyTokens[idx] || 0, val, vm.historyTimes[idx]);
            return `<span class="agy-ctx-hud-led" style="--led-i:${i};--led-h:${Math.max(16, Math.round(val))}%;--led-alpha:${i >= hudBarCount - 5 ? 0.96 : 0.68}" data-level="${lvl}" data-target-pct="${val}" data-hist-label="${escapeHtml(tip)}" data-hist-idx="${i}" data-hist-total="${hudBarCount}"${cur}></span>`;
        })
            .join('');
        const ticks = '<line class="agy-ctx-hud-tick agy-ctx-hud-tick-major" x1="13.5" y1="78" x2="7.5" y2="78"/>' +
            '<line class="agy-ctx-hud-tick" x1="13.03" y1="67.39" x2="9.68" y2="66.86"/>' +
            '<line class="agy-ctx-hud-tick" x1="15.52" y1="57.05" x2="12.28" y2="56"/>' +
            '<line class="agy-ctx-hud-tick" x1="19.59" y1="47.22" x2="16.56" y2="45.68"/>' +
            '<line class="agy-ctx-hud-tick" x1="25.15" y1="38.15" x2="22.4" y2="36.15"/>' +
            '<line class="agy-ctx-hud-tick agy-ctx-hud-tick-major" x1="32.98" y1="30.98" x2="28.73" y2="26.73"/>' +
            '<line class="agy-ctx-hud-tick" x1="40.15" y1="23.15" x2="38.15" y2="20.4"/>' +
            '<line class="agy-ctx-hud-tick" x1="49.22" y1="17.59" x2="47.68" y2="14.56"/>' +
            '<line class="agy-ctx-hud-tick" x1="59.05" y1="13.52" x2="58" y2="10.28"/>' +
            '<line class="agy-ctx-hud-tick" x1="69.39" y1="11.03" x2="68.86" y2="7.68"/>' +
            '<line class="agy-ctx-hud-tick agy-ctx-hud-tick-major" x1="80" y1="11.5" x2="80" y2="5.5"/>' +
            '<line class="agy-ctx-hud-tick" x1="90.61" y1="11.03" x2="91.14" y2="7.68"/>' +
            '<line class="agy-ctx-hud-tick" x1="100.95" y1="13.52" x2="102" y2="10.28"/>' +
            '<line class="agy-ctx-hud-tick" x1="110.78" y1="17.59" x2="112.32" y2="14.56"/>' +
            '<line class="agy-ctx-hud-tick" x1="119.85" y1="23.15" x2="121.85" y2="20.4"/>' +
            '<line class="agy-ctx-hud-tick agy-ctx-hud-tick-major" x1="127.02" y1="30.98" x2="131.27" y2="26.73"/>' +
            '<line class="agy-ctx-hud-tick" x1="134.85" y1="38.15" x2="137.6" y2="36.15"/>' +
            '<line class="agy-ctx-hud-tick" x1="140.41" y1="47.22" x2="143.44" y2="45.68"/>' +
            '<line class="agy-ctx-hud-tick" x1="144.48" y1="57.05" x2="147.72" y2="56"/>' +
            '<line class="agy-ctx-hud-tick" x1="146.97" y1="67.39" x2="150.32" y2="66.86"/>' +
            '<line class="agy-ctx-hud-tick agy-ctx-hud-tick-major" x1="146.5" y1="78" x2="152.5" y2="78"/>';
        return (`<div class="agy-ctx-hud-shell" data-target-hud-pct="${vm.pct.toFixed(1)}" style="--hud-pct:${vm.pct.toFixed(1)};--hud-compact-pct:${vm.compactPct}">` +
            `<div class="agy-ctx-hud-head">` +
            `<div class="agy-ctx-hud-title-wrap"><span class="agy-ctx-hud-beacon" aria-hidden="true"></span><span class="agy-ctx-hud-model" title="${escapeHtml(vm.modelName)}">${escapeHtml(vm.modelName)}</span></div>` +
            `<div class="agy-ctx-hud-controls">` +
            `<span class="agy-ctx-hud-badge" data-source="${vm.badgeSource}">${vm.badge}</span>` +
            `<button type="button" class="agy-ctx-gear-btn agy-ctx-hud-icon-btn" data-agy-action="settings" aria-label="Context settings" title="Card settings">${GEAR_SVG}</button>` +
            `<button type="button" class="agy-ctx-hud-icon-btn agy-ctx-hud-collapse-btn" data-agy-action="collapse" aria-label="Toggle collapse" title="Collapse"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4.5 9.75 8 6.25l3.5 3.5"/></svg></button>` +
            `</div></div>` +
            `<div class="agy-ctx-hud-body">` +
            `<div class="agy-ctx-hud-hero"><div class="agy-ctx-hud-gauge-wrap">` +
            `<svg class="agy-ctx-hud-gauge-svg" viewBox="0 0 160 92" width="204" height="117" aria-hidden="true">` +
            `<defs><linearGradient id="agy-hud-grad-low" gradientUnits="userSpaceOnUse" x1="20" y1="78" x2="140" y2="78"><stop offset="0%" stop-color="#22D3EE"/><stop offset="100%" stop-color="#34D399"/></linearGradient>` +
            `<linearGradient id="agy-hud-grad-warn" gradientUnits="userSpaceOnUse" x1="20" y1="78" x2="140" y2="78"><stop offset="0%" stop-color="#F59E0B"/><stop offset="100%" stop-color="#FCD34D"/></linearGradient>` +
            `<linearGradient id="agy-hud-grad-crit" gradientUnits="userSpaceOnUse" x1="20" y1="78" x2="140" y2="78"><stop offset="0%" stop-color="#F87171"/><stop offset="100%" stop-color="#FB7185"/></linearGradient></defs>` +
            `<g class="agy-ctx-hud-ticks">${ticks}</g>` +
            `<path class="agy-ctx-hud-inner-ring" d="M 29 78 A 51 51 0 0 1 131 78"/><line class="agy-ctx-hud-horizon" x1="16" y1="78" x2="144" y2="78"/>` +
            `<text class="agy-ctx-hud-scale-num" x="20" y="88.5">0</text><text class="agy-ctx-hud-scale-num" x="140" y="88.5">100</text>` +
            `<path class="agy-ctx-hud-arc-track" d="M 20 78 A 60 60 0 0 1 140 78"/>` +
            `<g class="agy-ctx-hud-thresh"><polygon class="agy-ctx-hud-thresh-bug" points="14.2,78 10.2,75.7 10.2,80.3"/></g>` +
            `<path class="agy-ctx-hud-arc-fill" d="M 20 78 A 60 60 0 0 1 140 78" stroke-dasharray="${arcLen}" stroke-dashoffset="${targetOffset}" data-start-offset="${arcLen}" data-target-pct="${vm.pct.toFixed(1)}" data-target-offset="${targetOffset}"/>` +
            `<g class="agy-ctx-hud-needle" data-target-pct="${vm.pct.toFixed(1)}" style="transform-origin:80px 78px;transform:rotate(${((vm.pct / 100) * 180).toFixed(2)}deg)"><circle class="agy-ctx-hud-needle-halo" cx="20" cy="78" r="6"/><line class="agy-ctx-hud-needle-fin" x1="14.5" y1="78" x2="26" y2="78"/><circle class="agy-ctx-hud-needle-dot" cx="20" cy="78" r="2.6"/></g>` +
            `</svg>` +
            `<div class="agy-ctx-hud-gauge-center"><div class="agy-ctx-hud-pct-row">${countSpan(vm.known && vm.limit ? vm.rawPct : undefined, 'float', vm.pctText, { decimals: 1, cls: 'agy-ctx-hud-pct-num' })}<span class="agy-ctx-hud-pct-unit">%</span></div><div class="agy-ctx-hud-pct-label">USED</div></div>` +
            `</div>` +
            `<div class="agy-ctx-hud-tokens">${countSpan(vm.known ? vm.count : undefined, 'comma', vm.usedText, { prefix: vm.actual ? '' : '~', cls: 'agy-ctx-hud-tokens-used' })}<span class="agy-ctx-hud-tokens-sep">/</span><span class="agy-ctx-hud-tokens-max">${escapeHtml(vm.maxText)}</span><span class="agy-ctx-hud-tokens-tag">TOK</span></div></div>` +
            `<div class="agy-ctx-hud-grid">` +
            `<div class="agy-ctx-hud-col-head">Breakdown</div><div class="agy-ctx-hud-col-head agy-ctx-hud-col-head-perf">Performance</div>` +
            `<div class="agy-ctx-hud-tile agy-ctx-hud-tile-accent" style="--hud-i:0" title="${escapeHtml(vm.compactVal)}"><span class="agy-ctx-hud-tile-label">${escapeHtml(vm.compactLabel)}</span><span class="agy-ctx-hud-tile-val">${animCompactHtml(vm, true)}</span><span class="agy-ctx-hud-mini-track"><span class="agy-ctx-hud-mini-fill agy-ctx-pop-fill" style="width:${vm.compactFillPct.toFixed(1)}%" data-target-width="${vm.compactFillPct.toFixed(1)}%"></span></span></div>` +
            `<div class="agy-ctx-hud-tile" style="--hud-i:1"><span class="agy-ctx-hud-tile-label">Speed · TTFT</span><span class="agy-ctx-hud-tile-val agy-ctx-hud-val-pair">${countSpan(vm.speedNum, 'speed', vm.speedText)}<span class="agy-ctx-hud-val-sep">·</span>${countSpan(vm.ttftMsNum, 'latency', vm.ttftText, { suffix: ' TTFT', cls: 'agy-ctx-hud-val-sub' })}</span></div>` +
            `<div class="agy-ctx-hud-tile" style="--hud-i:2"><span class="agy-ctx-hud-tile-label">Chat</span><span class="agy-ctx-hud-tile-val">${countSpan(vm.chatTokens, 'compact', vm.chatText, { prefix: '~' })}</span></div>` +
            `<div class="agy-ctx-hud-tile" style="--hud-i:3"><span class="agy-ctx-hud-tile-label" style="display:flex;align-items:center;justify-content:space-between;gap:4px"><span>Prompt Cache</span>${renderCacheStatusBadge(vm, true)}</span><span class="agy-ctx-hud-tile-val" style="display:flex;flex-direction:column;gap:1px">${vm.actual
                ? `<span>${countSpan(vm.cacheNewNum, 'compact', vm.cacheNewText)} New</span><span class="agy-ctx-hud-val-sub">${countSpan(vm.cacheHitNum, 'compact', vm.cacheHitText)} Cached${vm.cachePct !== undefined ? ` <span style="color:${vm.cacheColor};font-weight:600">(${countSpan(vm.cachePct, 'int', `${vm.cachePct}%`, { suffix: '%' })})</span>` : ''}</span>`
                : '—'}</span></div>` +
            `<div class="agy-ctx-hud-tile" style="--hud-i:4"><span class="agy-ctx-hud-tile-label">System · Tools</span><span class="agy-ctx-hud-tile-val">${vm.overheadSplitHtml ?? countSpan(vm.overheadTokens, 'compact', vm.overheadText)}</span></div>` +
            `<div class="agy-ctx-hud-tile" style="--hud-i:5"><span class="agy-ctx-hud-tile-label">Last Reply</span><span class="agy-ctx-hud-tile-val">${countSpan(vm.replyNum, 'compact', vm.replyText)}</span></div>` +
            `</div>` +
            (cardSettings.showHistory
                ? `<div class="agy-ctx-hud-history"><div class="agy-ctx-hist-tip" style="top:-6px"></div><div class="agy-ctx-hud-hist-head"><span class="agy-ctx-hud-hist-title">Context History</span><span class="agy-ctx-hud-hist-sub">${cardSettings.historyBars}-TURN LED STRIP</span></div><div class="agy-ctx-hud-led-track">${ledBars}</div></div>`
                : '') +
            (cardSettings.showSession
                ? `<div class="agy-ctx-hud-footer"><div class="agy-ctx-hud-foot-item"><span class="agy-ctx-hud-foot-k">Session total</span><span class="agy-ctx-hud-foot-v">${animSessionHtml(vm)}</span></div><span class="agy-ctx-hud-foot-sep" aria-hidden="true"></span><div class="agy-ctx-hud-foot-item"><span class="agy-ctx-hud-foot-k">Turns · Compactions</span><span class="agy-ctx-hud-foot-v">${animTurnsHtml(vm)}</span></div></div>`
                : '') +
            (cardSettings.showCost && vm.costLineText
                ? `<div class="agy-ctx-hud-footer" style="padding-top:6px;padding-bottom:6px;justify-content:space-between" title="${escapeHtml(vm.costTitle || '')}"><span class="agy-ctx-hud-foot-k">Token cost</span><span class="agy-ctx-hud-foot-v" style="color:#34D399">${escapeHtml(vm.costLineText)}</span></div>`
                : '') +
            `</div></div>`);
    };
    /* ── Card #3: Prism Stacked ─────────────────────────────────────────────── */
    const renderPrismCard = (vm) => {
        const pts = vm.historyPcts.length >= 2 ? vm.historyPcts : [Math.max(1, vm.pct * 0.45), vm.pct];
        const maxV = Math.max(25, ...pts);
        const coords = pts.map((v, i) => [
            4 + (i / (pts.length - 1)) * 306,
            27 - (v / maxV) * 21,
            v,
        ]);
        let line = `M${coords[0][0].toFixed(1)},${coords[0][1].toFixed(1)}`;
        for (let i = 1; i < coords.length; i++) {
            const mx = ((coords[i - 1][0] + coords[i][0]) / 2).toFixed(1);
            line += ` Q${coords[i - 1][0].toFixed(1)},${coords[i - 1][1].toFixed(1)} ${mx},${((coords[i - 1][1] + coords[i][1]) / 2).toFixed(1)}`;
        }
        const last = coords[coords.length - 1];
        line += ` L${last[0].toFixed(1)},${last[1].toFixed(1)}`;
        const area = `${line} L${last[0].toFixed(1)},29 L${coords[0][0].toFixed(1)},29 Z`;
        const firstPrismTurn = Math.max(1, (vm.turns || vm.historyTokens.length) - vm.historyTokens.length + 1);
        const hasHistPts = vm.historyPcts.length >= 2;
        const hoverCircles = coords
            .map((c, i) => {
            const turnNum = hasHistPts ? firstPrismTurn + i : i === 0 ? 1 : Math.max(1, vm.turns || 1);
            const tok = hasHistPts ? vm.historyTokens[i] || 0 : vm.count;
            const ms = hasHistPts ? vm.historyTimes[i] : vm.historyTimes[vm.historyTimes.length - 1];
            const tip = fmtTurnTip(turnNum, tok, c[2], ms);
            return `<circle class="agy-ctx-prism-wave-pt" data-wave-pct="${c[2].toFixed(1)}%" data-wave-turn="T${turnNum}" data-wave-label="${escapeHtml(tip)}" cx="${c[0].toFixed(1)}" cy="${c[1].toFixed(1)}" r="6"/>`;
        })
            .join('');
        const prismLastTip = fmtTurnTip(Math.max(1, vm.turns || vm.historyTokens.length || 1), vm.historyTokens[vm.historyTokens.length - 1] || vm.count, vm.rawPct, vm.historyTimes[vm.historyTimes.length - 1]);
        const waveSvg = `<svg class="agy-ctx-prism-wave-svg" viewBox="0 0 316 30">` +
            `<defs><linearGradient id="agy-prism-wave-grad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#34d399" stop-opacity="0.32"/><stop offset="100%" stop-color="#34d399" stop-opacity="0"/></linearGradient></defs>` +
            `<line class="agy-ctx-prism-wave-grid" x1="0" y1="29" x2="316" y2="29"/>` +
            `<path class="agy-ctx-prism-wave-area" d="${area}" fill="url(#agy-prism-wave-grad)"/>` +
            `<path class="agy-ctx-prism-wave-line" data-target-path-len="340" d="${line}"/>` +
            `<circle class="agy-ctx-prism-wave-halo" cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="5.5"/>` +
            `<circle class="agy-ctx-prism-wave-dot" cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="2.75"/>` +
            hoverCircles +
            `</svg>`;
        return (`<div class="agy-ctx-prism-header">` +
            `<div class="agy-ctx-prism-title"><span class="agy-ctx-prism-model" title="${escapeHtml(vm.modelName)}">${escapeHtml(vm.modelName)}</span><span class="agy-ctx-prism-badge" data-source="${vm.badgeSource}">${vm.badge}</span></div>` +
            `<div class="agy-ctx-prism-actions">` +
            `<button type="button" class="agy-ctx-gear-btn agy-ctx-prism-icon-btn" data-agy-action="settings" title="Card settings" aria-label="Context card settings">${GEAR_SVG}</button>` +
            `<button type="button" class="agy-ctx-prism-icon-btn agy-ctx-prism-collapse-btn" data-agy-action="collapse" title="Toggle details" aria-label="Toggle details"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4.25 9.75 8 6l3.75 3.75"/></svg></button>` +
            `</div></div>` +
            `<div class="agy-ctx-prism-body">` +
            `<div class="agy-ctx-prism-hero">` +
            `<div class="agy-ctx-prism-hero-top">` +
            `<div class="agy-ctx-prism-tokens">${countSpan(vm.known ? vm.count : undefined, 'comma', vm.usedText, { prefix: vm.actual ? '' : '~', cls: 'agy-ctx-prism-used' })}<span class="agy-ctx-prism-sep">/</span><span class="agy-ctx-prism-max">${escapeHtml(vm.maxText)}</span></div>` +
            `<span class="agy-ctx-prism-pct-badge" data-level="${vm.level === 'muted' ? 'ok' : vm.level}">${countSpan(vm.known && vm.limit ? vm.rawPct : undefined, 'float', vm.pctText, { decimals: 1, cls: 'agy-ctx-prism-pct-val' })}<span class="agy-ctx-prism-pct-unit">%</span></span>` +
            `</div>` +
            `<div class="agy-ctx-prism-bar-wrap"><div class="agy-ctx-prism-bar-track">` +
            `<div class="agy-ctx-prism-seg agy-ctx-prism-seg-chat agy-ctx-pop-fill" style="width:${vm.chatPct}%" data-target-width="${vm.chatPct}%" title="Chat: ${escapeHtml(vm.chatText)} (${vm.chatPct}%)"></div>` +
            `<div class="agy-ctx-prism-seg agy-ctx-prism-seg-overhead" style="width:${vm.overheadPct}%" data-target-width="${vm.overheadPct}%" title="Tools & system: ${escapeHtml(vm.overheadText)} (${vm.overheadPct}%)"></div>` +
            `<div class="agy-ctx-prism-seg-free" title="Free headroom"></div></div>` +
            `<div class="agy-ctx-prism-tick" style="left:${vm.compactPct}%" data-active="${vm.hasCustomCompact}" data-reached="${vm.nearCompact}" title="${escapeHtml(vm.compactLabel)}: ${escapeHtml(vm.compactVal)}"></div>` +
            `</div>` +
            `<div class="agy-ctx-prism-legend">` +
            `<div class="agy-ctx-prism-leg-item"><span class="agy-ctx-prism-leg-key"><span class="agy-ctx-prism-dot agy-ctx-prism-dot-chat"></span><span class="agy-ctx-prism-leg-label">Chat</span></span><span class="agy-ctx-prism-leg-val">${countSpan(vm.chatTokens, 'compact', vm.chatText, { prefix: '~' })}</span></div>` +
            `<div class="agy-ctx-prism-leg-item"><span class="agy-ctx-prism-leg-key"><span class="agy-ctx-prism-dot agy-ctx-prism-dot-overhead"></span><span class="agy-ctx-prism-leg-label">Tools &amp; system</span></span><span class="agy-ctx-prism-leg-val">${countSpan(vm.overheadTokens, 'compact', vm.overheadText)}</span></div>` +
            `<div class="agy-ctx-prism-leg-item agy-ctx-prism-leg-compact"><span class="agy-ctx-prism-leg-key"><span class="agy-ctx-prism-dot agy-ctx-prism-dot-tick"></span><span class="agy-ctx-prism-leg-label">${escapeHtml(vm.compactLabel)}</span></span><span class="agy-ctx-prism-leg-val" title="${escapeHtml(vm.compactVal)}">${animCompactHtml(vm, true)}</span></div>` +
            `</div></div>` +
            `<div class="agy-ctx-prism-pills">` +
            `<div class="agy-ctx-prism-pill"><div class="agy-ctx-prism-pill-head"><svg class="agy-ctx-prism-pill-ico agy-ctx-prism-pill-ico-speed" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M9.2 1.8 3.6 9h4.2l-1 5.2L12.4 7H8.2l1-5.2Z"/></svg><span>Speed</span></div><div class="agy-ctx-prism-pill-val">${countSpan(vm.speedNum, 'speed', vm.speedText)}</div><div class="agy-ctx-prism-pill-sub">${countSpan(vm.ttftMsNum, 'latency', vm.ttftText, { suffix: ' TTFT' })}</div></div>` +
            `<div class="agy-ctx-prism-pill"><div class="agy-ctx-prism-pill-head"><svg class="agy-ctx-prism-pill-ico agy-ctx-prism-pill-ico-cache" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round"><path d="m8 2.2 5.5 3-5.5 3-5.5-3 5.5-3Z"/><path d="m2.5 8.1 5.5 3 5.5-3"/><path d="m2.5 10.9 5.5 3 5.5-3"/></svg><span>Cache Hit</span></div><div class="agy-ctx-prism-pill-val" style="color:${vm.cacheColor}">${countSpan(vm.cachePct, 'int', vm.cachePct !== undefined ? `${vm.cachePct}%` : '—', { suffix: '%' })}</div><div class="agy-ctx-prism-pill-sub">${countSpan(vm.cacheNewNum, 'compact', vm.cacheNewText)} new · ${countSpan(vm.cacheHitNum, 'compact', vm.cacheHitText)}</div>${vm.cacheLive !== undefined ? `<div style="margin-top:4px">${renderCacheStatusBadge(vm, true)}</div>` : ''}</div>` +
            `<div class="agy-ctx-prism-pill"><div class="agy-ctx-prism-pill-head"><svg class="agy-ctx-prism-pill-ico agy-ctx-prism-pill-ico-reply" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round"><path d="M6.2 4.5 2.5 8l3.7 3.5"/><path d="M2.8 8h7.4a3.3 3.3 0 0 1 3.3 3.3v1.2"/></svg><span>Last Reply</span></div><div class="agy-ctx-prism-pill-val">${countSpan(vm.replyNum, 'compact', vm.replyText)}</div><div class="agy-ctx-prism-pill-sub">output tokens</div></div>` +
            `</div>` +
            (cardSettings.showHistory
                ? `<div class="agy-ctx-prism-wave-section"><div class="agy-ctx-prism-wave-card"><div class="agy-ctx-prism-wave-head"><span class="agy-ctx-prism-wave-title">Context History</span><span class="agy-ctx-prism-wave-readout">${countSpan(vm.rawPct, 'float', `${vm.pctText}%`, { decimals: 1, suffix: '%' })} now</span></div><div class="agy-ctx-prism-wave-box">${waveSvg}<div class="agy-ctx-prism-wave-tip">${escapeHtml(prismLastTip)}</div></div></div></div>`
                : '') +
            (cardSettings.showSession
                ? `<div class="agy-ctx-prism-footer"><div class="agy-ctx-prism-foot-group"><span class="agy-ctx-prism-foot-label">Session</span><span class="agy-ctx-prism-foot-val">${animSessionHtml(vm)}</span></div><div class="agy-ctx-prism-foot-group agy-ctx-prism-foot-right"><span class="agy-ctx-prism-foot-label">Turns</span><span class="agy-ctx-prism-foot-val">${animTurnsHtml(vm)}</span></div></div>`
                : '') +
            (cardSettings.showCost && vm.costLineText
                ? `<div class="agy-ctx-prism-footer" style="padding-top:6px;padding-bottom:6px;border-top:1px solid rgba(255,255,255,.06)" title="${escapeHtml(vm.costTitle || '')}"><div class="agy-ctx-prism-foot-group" style="width:100%;display:flex;align-items:center;justify-content:space-between"><span class="agy-ctx-prism-foot-label">Token cost</span><span class="agy-ctx-prism-foot-val" style="color:#34D399">${escapeHtml(vm.costLineText)}</span></div></div>`
                : '') +
            `</div>`);
    };
    /* ── Card #4: Kinetic Bento ─────────────────────────────────────────────── */
    const renderBentoCard = (vm) => {
        const liquidPct = `${Math.max(4, vm.pct).toFixed(1)}%`;
        const bentoBars = cardSettings.historyBars;
        const padBento = Math.max(0, bentoBars - vm.historyPcts.length);
        const firstBentoTurn = Math.max(1, (vm.turns || vm.historyTokens.length) - vm.historyTokens.length + 1);
        const hist16 = Array.from({ length: bentoBars }, (_, i) => {
            const idx = i - padBento;
            return idx >= 0 ? vm.historyPcts[idx] : 0;
        });
        const ctxCells = hist16
            .map((val, i) => {
            const idx = i - padBento;
            const lvl = val <= 0 ? 0 : Math.min(5, Math.max(1, Math.ceil((val / 100) * 5)));
            const cls = i === bentoBars - 1 && val > 0 ? 'agy-ctx-bento-cell agy-ctx-bento-cell-latest' : 'agy-ctx-bento-cell';
            const tip = idx >= 0 && val > 0 ? fmtTurnTip(firstBentoTurn + idx, vm.historyTokens[idx] || 0, val, vm.historyTimes[idx]) : 'No turn';
            return `<span class="${cls}" data-level="${lvl}" style="--bento-cell-i:${i}" data-hist-label="${escapeHtml(tip)}" data-hist-idx="${i}" data-hist-total="${bentoBars}"></span>`;
        })
            .join('');
        const cacheLvl = vm.cachePct !== undefined ? Math.min(5, Math.max(1, Math.ceil((vm.cachePct / 100) * 5))) : 0;
        const cacheCells = hist16
            .map((val, i) => {
            const lvl = val <= 0 ? 0 : Math.max(1, Math.min(5, Math.round((cacheLvl * (i + 4)) / (bentoBars + 3))));
            const cls = i === bentoBars - 1 && val > 0 ? 'agy-ctx-bento-cell agy-ctx-bento-cell-latest' : 'agy-ctx-bento-cell';
            return `<span class="${cls}" data-level="${lvl}" style="--bento-cell-i:${i}" title="Cache density"></span>`;
        })
            .join('');
        const bentoSpark = (() => {
            if (!cardSettings.showSparkline || vm.sparkValues.length < 2)
                return '';
            const min = Math.min(...vm.sparkValues) * 0.85;
            const max = Math.max(...vm.sparkValues) * 1.05 || 1;
            const cs = vm.sparkValues.map((v, i) => [2 + (i / (vm.sparkValues.length - 1)) * 63, 19 - ((v - min) / (max - min || 1)) * 14]);
            const d = cs.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
            const end = cs[cs.length - 1];
            return `<svg class="agy-ctx-bento-spark" viewBox="0 0 68 22" aria-hidden="true"><path class="agy-ctx-bento-spark-area" d="${d} L${end[0].toFixed(1)},21 L2,21 Z"/><path class="agy-ctx-bento-spark-line" data-target-path-len="90" d="${d}"/><circle class="agy-ctx-bento-spark-dot" cx="${end[0].toFixed(1)}" cy="${end[1].toFixed(1)}" r="2.3"/></svg>`;
        })();
        return (`<div class="agy-ctx-bento-head">` +
            `<div class="agy-ctx-bento-head-left"><span class="agy-ctx-bento-model" title="${escapeHtml(vm.modelName)}">${escapeHtml(vm.modelName)}</span><span class="agy-ctx-bento-badge" data-source="${vm.badgeSource}"><span class="agy-ctx-bento-badge-dot"></span>${vm.badge}</span></div>` +
            `<div class="agy-ctx-bento-head-actions">` +
            `<button type="button" class="agy-ctx-gear-btn agy-ctx-bento-icon-btn" data-agy-action="settings" title="Card settings" aria-label="Context card settings">${GEAR_SVG}</button>` +
            `<button type="button" class="agy-ctx-bento-icon-btn agy-ctx-bento-collapse-btn" data-agy-action="collapse" title="Collapse card" aria-label="Collapse card"><svg class="agy-ctx-bento-chevron" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4.25 6.25 8 10l3.75-3.75"/></svg></button>` +
            `</div></div>` +
            `<div class="agy-ctx-bento-body"><div class="agy-ctx-bento-hero">` +
            `<div class="agy-ctx-bento-tile agy-ctx-bento-meter" style="--bento-stagger:0ms">` +
            (vm.hasCustomCompact ? `<div class="agy-ctx-bento-threshold" style="bottom:${vm.compactPct}%"><span class="agy-ctx-bento-threshold-tag">${vm.compactPct}%</span></div>` : '') +
            `<div class="agy-ctx-bento-liquid agy-ctx-pop-fill" data-target-height="${liquidPct}" style="height:${liquidPct}">` +
            `<div class="agy-ctx-bento-wave-wrap" aria-hidden="true"><svg class="agy-ctx-bento-wave agy-ctx-bento-wave-back" viewBox="0 0 240 12" preserveAspectRatio="none"><path d="M0,6 C20,10 40,10 60,6 C80,2 100,2 120,6 C140,10 160,10 180,6 C200,2 220,2 240,6 L240,12 L0,12 Z"/></svg><svg class="agy-ctx-bento-wave agy-ctx-bento-wave-front" viewBox="0 0 240 12" preserveAspectRatio="none"><path class="agy-ctx-bento-wave-fill" d="M0,6 C20,2 40,2 60,6 C80,10 100,10 120,6 C140,2 160,2 180,6 C200,10 220,10 240,6 L240,12 L0,12 Z"/><path class="agy-ctx-bento-wave-crest" d="M0,6 C20,2 40,2 60,6 C80,10 100,10 120,6 C140,2 160,2 180,6 C200,10 220,10 240,6"/></svg></div>` +
            `<div class="agy-ctx-bento-liquid-body"></div><div class="agy-ctx-bento-meniscus-glow" aria-hidden="true"></div></div>` +
            `<div class="agy-ctx-bento-meter-content"><span class="agy-ctx-bento-label">Context</span>` +
            `<div class="agy-ctx-bento-meter-center">${countSpan(vm.known && vm.limit ? vm.rawPct : undefined, 'float', `${vm.pctText}%`, { decimals: 1, suffix: '%', cls: 'agy-ctx-bento-pct' })}` +
            `<span class="agy-ctx-bento-ratio">${countSpan(vm.known ? vm.count : undefined, 'compact', vm.known ? formatCompactTokens(vm.count) : '—')} <span class="agy-ctx-bento-ratio-sep">/</span> ${vm.limit ? formatCompactTokens(vm.limit) : '—'}</span></div>` +
            `<span class="agy-ctx-bento-meter-sub">${countSpan(vm.freeNum, 'compact', vm.freeText, { suffix: ' free' })}</span></div></div>` +
            `<div class="agy-ctx-bento-hero-right">` +
            `<div class="agy-ctx-bento-tile agy-ctx-bento-kpi agy-ctx-bento-speed" style="--bento-stagger:45ms"><div class="agy-ctx-bento-kpi-top"><span class="agy-ctx-bento-label-wrap"><span class="agy-ctx-bento-dot agy-ctx-bento-dot-sky"></span><span class="agy-ctx-bento-label">Speed</span></span><span class="agy-ctx-bento-ttft">${countSpan(vm.ttftMsNum, 'latency', vm.ttftText, { suffix: ' TTFT' })}</span></div>` +
            `<div class="agy-ctx-bento-kpi-main"><span class="agy-ctx-bento-kpi-figure">${countSpan(vm.speedNum, 'int', vm.speedNum !== undefined ? String(vm.speedNum) : '—', { cls: 'agy-ctx-bento-kpi-val agy-ctx-bento-sky' })}<span class="agy-ctx-bento-kpi-unit">${vm.speedNum !== undefined ? 't/s' : ''}</span></span>${bentoSpark}</div></div>` +
            `<div class="agy-ctx-bento-tile agy-ctx-bento-kpi agy-ctx-bento-cache" style="--bento-stagger:90ms"><div class="agy-ctx-bento-kpi-top"><span class="agy-ctx-bento-label-wrap"><span class="agy-ctx-bento-dot agy-ctx-bento-dot-purple"></span><span class="agy-ctx-bento-label">Prompt cache</span></span>${renderCacheStatusBadge(vm, true) || `<div class="agy-ctx-bento-cache-bar" aria-hidden="true"><div class="agy-ctx-bento-cache-fill" data-target-width="${vm.cachePct ?? 0}%" style="width:${vm.cachePct ?? 0}%"></div></div>`}</div>` +
            `<div class="agy-ctx-bento-kpi-main"><span class="agy-ctx-bento-kpi-figure">${countSpan(vm.cachePct, 'int', vm.cachePct !== undefined ? `${vm.cachePct}%` : '—', { suffix: '%', cls: 'agy-ctx-bento-kpi-val agy-ctx-bento-purple' })}</span><span class="agy-ctx-bento-cache-meta">${countSpan(vm.cacheNewNum, 'compact', vm.cacheNewText)} new · ${countSpan(vm.cacheHitNum, 'compact', vm.cacheHitText)} cached</span></div></div>` +
            `</div></div>` +
            `<div class="agy-ctx-bento-strip">` +
            `<div class="agy-ctx-bento-tile agy-ctx-bento-mini" style="--bento-stagger:135ms" title="${escapeHtml(vm.compactVal)}"><div class="agy-ctx-bento-mini-head"><span class="agy-ctx-bento-label">Auto-compact</span>${vm.hasCustomCompact ? `<span class="agy-ctx-bento-mini-tag">${vm.compactPct}%</span>` : ''}</div><span class="agy-ctx-bento-mini-val agy-ctx-bento-accent-text">${vm.hasCustomCompact && vm.untilCompactNum !== undefined ? countSpan(vm.untilCompactNum, 'compact', `${formatCompactTokens(vm.untilCompactNum)} left`, { suffix: ' left' }) : escapeHtml(vm.compactVal === 'Automatic (Antigravity)' ? 'Automatic' : vm.compactVal.split(' · ')[0])}</span><span class="agy-ctx-bento-mini-sub">${escapeHtml(vm.compactSub)}</span></div>` +
            `<div class="agy-ctx-bento-tile agy-ctx-bento-mini" style="--bento-stagger:165ms"><div class="agy-ctx-bento-mini-head"><span class="agy-ctx-bento-label">Chat messages</span></div><span class="agy-ctx-bento-mini-val">${countSpan(vm.chatTokens, 'compact', vm.chatText, { prefix: '~' })}</span><span class="agy-ctx-bento-mini-sub">Visible chat</span></div>` +
            `<div class="agy-ctx-bento-tile agy-ctx-bento-mini" style="--bento-stagger:195ms"><div class="agy-ctx-bento-mini-head"><span class="agy-ctx-bento-label">Tools &amp; sys</span></div><span class="agy-ctx-bento-mini-val">${countSpan(vm.overheadTokens, 'compact', vm.overheadText)}</span><span class="agy-ctx-bento-mini-sub">Hidden overhead</span></div>` +
            `</div>` +
            (cardSettings.showSession
                ? `<div class="agy-ctx-bento-footer">` +
                    `<div class="agy-ctx-bento-tile agy-ctx-bento-session" style="--bento-stagger:225ms"><div class="agy-ctx-bento-footer-top"><span class="agy-ctx-bento-label">Session total</span><span class="agy-ctx-bento-reply-chip">Last reply <strong>${countSpan(vm.replyNum, 'compact', vm.replyText)}</strong></span></div><div class="agy-ctx-bento-session-val"><span>${countSpan(vm.sessionInNum, 'compact', vm.sessionInText)} <em class="agy-ctx-bento-dim">in</em></span><span class="agy-ctx-bento-dot-sep">·</span><span>${countSpan(vm.sessionOutNum, 'compact', vm.sessionOutText)} <em class="agy-ctx-bento-dim">out</em></span></div></div>` +
                    `<div class="agy-ctx-bento-tile agy-ctx-bento-turns" style="--bento-stagger:255ms"><div class="agy-ctx-bento-footer-top"><span class="agy-ctx-bento-label">Turns · Compactions</span></div><div class="agy-ctx-bento-turns-val">${countSpan(vm.turns, 'comma', String(vm.turns), { cls: 'agy-ctx-bento-turns-num' })}<span class="agy-ctx-bento-dot-sep">·</span><span class="agy-ctx-bento-compacts-num" data-nonzero="${vm.compactions > 0}">${countSpan(vm.compactions, 'comma', String(vm.compactions))}</span></div></div></div>`
                : '') +
            (cardSettings.showCost && vm.costLineText
                ? `<div class="agy-ctx-bento-tile agy-ctx-bento-cost" style="--bento-stagger:270ms;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px" title="${escapeHtml(vm.costTitle || '')}"><span class="agy-ctx-bento-label">Token cost</span><span class="agy-ctx-bento-mini-val" style="font-size:12px;color:#34D399">${escapeHtml(vm.costLineText)}</span></div>`
                : '') +
            (cardSettings.showHistory
                ? `<div class="agy-ctx-bento-tile agy-ctx-bento-history" style="--bento-stagger:285ms"><div class="agy-ctx-hist-tip" style="top:-12px"></div><div class="agy-ctx-bento-history-top"><span class="agy-ctx-bento-label">Context history</span><span class="agy-ctx-bento-legend"><span class="agy-ctx-bento-legend-item"><span class="agy-ctx-bento-dot agy-ctx-bento-dot-emerald"></span>Ctx</span><span class="agy-ctx-bento-legend-item"><span class="agy-ctx-bento-dot agy-ctx-bento-dot-purple"></span>Cache</span><span class="agy-ctx-bento-dot-sep">·</span><span>${vm.turns}t</span></span></div><div class="agy-ctx-bento-matrix"><div class="agy-ctx-bento-matrix-row" data-row="context">${ctxCells}</div><div class="agy-ctx-bento-matrix-row" data-row="cache">${cacheCells}</div></div></div>`
                : '') +
            `</div>`);
    };
    /* ── Card #5: Swiss Precision ───────────────────────────────────────────── */
    const renderPrecisionCard = (vm) => {
        const activeBlocks = vm.known && vm.limit && vm.count > 0 ? Math.max(1, Math.min(24, Math.round(vm.fraction * 24))) : 0;
        const segs = Array.from({ length: 24 }, (_, i) => {
            const attrs = [
                `style="--seg-i:${i}"`,
                i < activeBlocks ? 'data-active="1"' : '',
                i === activeBlocks - 1 ? 'data-head="1"' : '',
                ((i + 1) / 24) * 100 >= vm.compactPct ? 'data-zone="compact"' : '',
            ].filter(Boolean).join(' ');
            return `<span class="agy-ctx-prec-seg" ${attrs}></span>`;
        }).join('');
        const histCols = (() => {
            const barMax = cardSettings.historyBars;
            const pts = vm.historyPcts.slice(-barMax);
            const toks = vm.historyTokens.slice(-barMax);
            const times = vm.historyTimes.slice(-barMax);
            const firstPrecTurn = Math.max(1, (vm.turns || toks.length) - toks.length + 1);
            const padCount = Math.max(0, barMax - pts.length);
            const list = [...Array(padCount).fill(-1), ...pts];
            return list
                .map((v, i) => {
                if (v < 0)
                    return `<span class="agy-ctx-prec-hist-col" style="--col-i:${i};--h:8%" data-empty="1" data-hist-label="No turn" data-hist-idx="${i}" data-hist-total="${list.length}"></span>`;
                const idx = i - padCount;
                const isCur = i === list.length - 1;
                const isRecent = i >= list.length - 5 && !isCur;
                const tip = fmtTurnTip(firstPrecTurn + idx, toks[idx] || 0, v, times[idx]);
                return `<span class="agy-ctx-prec-hist-col" style="--col-i:${i};--h:${Math.max(4, Math.round(v))}%"${isCur ? ' data-current="1"' : isRecent ? ' data-recent="1"' : ''} data-hist-label="${escapeHtml(tip)}" data-hist-idx="${i}" data-hist-total="${list.length}"></span>`;
            })
                .join('');
        })();
        const peakPct = vm.historyPcts.length ? Math.max(...vm.historyPcts).toFixed(1) : vm.pctText;
        const precLevel = vm.level === 'ok' ? 'normal' : vm.level;
        return (`<div class="agy-ctx-prec-card" data-level="${precLevel}">` +
            `<div class="agy-ctx-prec-head">` +
            `<div class="agy-ctx-prec-head-left"><span class="agy-ctx-prec-accent-bar" aria-hidden="true"></span><span class="agy-ctx-prec-model" title="${escapeHtml(vm.modelName)}">${escapeHtml(vm.modelName)}</span><span class="agy-ctx-prec-badge" data-source="${vm.badgeSource}"><span class="agy-ctx-prec-badge-dot" aria-hidden="true"></span>${vm.badge}</span></div>` +
            `<div class="agy-ctx-prec-head-actions">` +
            `<button type="button" class="agy-ctx-gear-btn agy-ctx-prec-icon-btn" data-agy-action="settings" aria-label="Context card settings" title="Card settings">${GEAR_SVG}</button>` +
            `<button type="button" class="agy-ctx-prec-icon-btn agy-ctx-prec-collapse-btn" data-agy-action="collapse" aria-label="Collapse details" title="Collapse"><svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4.5 9.75L8 6.25l3.5 3.5"/></svg></button>` +
            `</div></div>` +
            `<div class="agy-ctx-prec-hero"><div class="agy-ctx-prec-hero-top">` +
            `<div class="agy-ctx-prec-pct">${countSpan(vm.known && vm.limit ? vm.rawPct : undefined, 'float', vm.pctText, { decimals: 1, cls: 'agy-ctx-prec-pct-val' })}<span class="agy-ctx-prec-pct-sym">%</span></div>` +
            `<div class="agy-ctx-prec-hero-meta"><span class="agy-ctx-prec-micro">CONTEXT WINDOW</span><div class="agy-ctx-prec-tokens">${countSpan(vm.known ? vm.count : undefined, 'comma', vm.usedText, { prefix: vm.actual ? '' : '~', cls: 'agy-ctx-prec-tokens-used' })}<span class="agy-ctx-prec-tokens-sep">/</span><span class="agy-ctx-prec-tokens-max">${escapeHtml(vm.maxText)}</span></div><span class="agy-ctx-prec-tokens-sub">${vm.hasCustomCompact ? `TOKENS · COMPACT @ ${vm.compactPct}%` : 'TOKENS · AUTO-COMPACT'}</span></div>` +
            `</div>` +
            `<div class="agy-ctx-prec-ruler-wrap" style="--compact-pct:${vm.compactPct}%"><div class="agy-ctx-prec-ruler-frame"><div class="agy-ctx-prec-ruler agy-ctx-pop-fill" style="width:100%" data-active-blocks="${activeBlocks}" data-total-blocks="24">${segs}<span class="agy-ctx-prec-threshold-pin" aria-hidden="true"></span></div></div>` +
            `<div class="agy-ctx-prec-ticks" aria-hidden="true"><span class="agy-ctx-prec-tick" data-pos="start" style="--tick-pos:0%">0%</span><span class="agy-ctx-prec-tick" style="--tick-pos:25%">25%</span><span class="agy-ctx-prec-tick" style="--tick-pos:50%">50%</span><span class="agy-ctx-prec-tick agy-ctx-prec-tick-compact" style="--tick-pos:${vm.compactPct}%">${vm.compactPct}%</span><span class="agy-ctx-prec-tick" data-pos="end" style="--tick-pos:100%">100%</span></div>` +
            `</div></div>` +
            `<div class="agy-ctx-prec-details">` +
            `<section class="agy-ctx-prec-sec"><div class="agy-ctx-prec-sec-head"><span class="agy-ctx-prec-sec-title">ALLOCATION</span><span class="agy-ctx-prec-sec-code">01</span></div><div class="agy-ctx-prec-rows">` +
            `<div class="agy-ctx-prec-row"><span class="agy-ctx-prec-key"><span class="agy-ctx-prec-dot agy-ctx-prec-dot-sky"></span>Chat messages</span><span class="agy-ctx-prec-val">${countSpan(vm.chatTokens, 'compact', vm.chatText, { prefix: '~' })}</span></div>` +
            `<div class="agy-ctx-prec-row"><span class="agy-ctx-prec-key"><span class="agy-ctx-prec-dot agy-ctx-prec-dot-indigo"></span>System · Tools</span><span class="agy-ctx-prec-val">${vm.overheadSplitHtml ?? countSpan(vm.overheadTokens, 'compact', vm.overheadText)}</span></div>` +
            `<div class="agy-ctx-prec-row"><span class="agy-ctx-prec-key"><span class="agy-ctx-prec-dot agy-ctx-prec-dot-amber"></span>${escapeHtml(vm.compactLabel)}</span><span class="agy-ctx-prec-val" style="color:${vm.compactColor}">${animCompactHtml(vm)}</span></div>` +
            `</div></section>` +
            `<section class="agy-ctx-prec-sec"><div class="agy-ctx-prec-sec-head"><span class="agy-ctx-prec-sec-title">PERFORMANCE</span><span class="agy-ctx-prec-sec-code">02</span></div><div class="agy-ctx-prec-rows">` +
            `<div class="agy-ctx-prec-row"><span class="agy-ctx-prec-key"><span class="agy-ctx-prec-dot agy-ctx-prec-dot-emerald"></span>Speed</span><span class="agy-ctx-prec-val">${countSpan(vm.speedNum, 'speed', vm.speedText)} <span class="agy-ctx-prec-dim">· ${countSpan(vm.ttftMsNum, 'latency', vm.ttftText, { suffix: ' TTFT' })}</span></span></div>` +
            `<div class="agy-ctx-prec-row" title="${escapeHtml(vm.cacheTooltip)}"><span class="agy-ctx-prec-key"><span class="agy-ctx-prec-dot agy-ctx-prec-dot-sky"></span>Prompt cache</span><span class="agy-ctx-prec-val">${animCacheHtml(vm)}</span></div>` +
            (vm.cacheLive !== undefined
                ? `<div class="agy-ctx-prec-row"><span class="agy-ctx-prec-key"><span class="agy-ctx-prec-dot ${vm.cacheLive ? 'agy-ctx-prec-dot-amber' : 'agy-ctx-prec-dot-sky'}"></span>Cache status</span><span class="agy-ctx-prec-val">${renderCacheStatusBadge(vm)}</span></div>`
                : '') +
            `<div class="agy-ctx-prec-row"><span class="agy-ctx-prec-key"><span class="agy-ctx-prec-dot agy-ctx-prec-dot-indigo"></span>Last reply</span><span class="agy-ctx-prec-val">${countSpan(vm.replyNum, 'compact', vm.replyText)}</span></div>` +
            `</div></section>` +
            (cardSettings.showSession || (cardSettings.showCost && vm.costLineText)
                ? `<section class="agy-ctx-prec-sec"><div class="agy-ctx-prec-sec-head"><span class="agy-ctx-prec-sec-title">SESSION</span><span class="agy-ctx-prec-sec-code">03</span></div><div class="agy-ctx-prec-rows">${cardSettings.showSession
                    ? `<div class="agy-ctx-prec-row"><span class="agy-ctx-prec-key"><span class="agy-ctx-prec-dot agy-ctx-prec-dot-emerald"></span>Session total</span><span class="agy-ctx-prec-val">${animSessionHtml(vm)}</span></div>` +
                        `<div class="agy-ctx-prec-row"><span class="agy-ctx-prec-key"><span class="agy-ctx-prec-dot agy-ctx-prec-dot-amber"></span>Turns · Compactions</span><span class="agy-ctx-prec-val">${animTurnsHtml(vm)}</span></div>`
                    : ''}${cardSettings.showCost && vm.costLineText
                    ? `<div class="agy-ctx-prec-row" title="${escapeHtml(vm.costTitle || '')}"><span class="agy-ctx-prec-key"><span class="agy-ctx-prec-dot agy-ctx-prec-dot-emerald"></span>Token cost</span><span class="agy-ctx-prec-val">${escapeHtml(vm.costLineText)}</span></div>`
                    : ''}</div></section>`
                : '') +
            `</div>` +
            (cardSettings.showHistory
                ? `<div class="agy-ctx-prec-history"><div class="agy-ctx-prec-hist-head"><span class="agy-ctx-prec-sec-title">CONTEXT HISTORY</span><span class="agy-ctx-prec-hist-meta">T1–T${Math.max(1, vm.turns)} · PEAK ${peakPct}%</span></div>` +
                    `<div class="agy-ctx-prec-hist-body" style="--compact-pct:${vm.compactPct}%;--curr-pct:${vm.pct.toFixed(1)}%"><div class="agy-ctx-prec-hist-bars"><div class="agy-ctx-hist-tip" style="top:-22px"></div><span class="agy-ctx-prec-hist-ref" aria-hidden="true"></span>${histCols}</div><div class="agy-ctx-prec-hist-axis"><span class="agy-ctx-prec-hist-badge">${countSpan(vm.rawPct, 'float', `${vm.pctText}%`, { decimals: 1, suffix: '%' })}</span></div></div></div>`
                : '') +
            `</div>`);
    };
    /* ── Built-in In-Card Settings Panel ────────────────────────────────────── */
    const renderSwitchRow = (label, key, checked, title = '') => `<label class="agy-ctx-set-row agy-ctx-set-toggle"${title ? ` title="${escapeHtml(title)}"` : ''}>` +
        `<span>${label}</span>` +
        `<span class="agy-ctx-sw"><input type="checkbox" data-agy-setting="${key}"${checked ? ' checked' : ''}><span class="agy-ctx-sw-track"></span></span>` +
        `</label>`;
    const renderSettingsPanel = () => {
        const dotColors = {
            obsidian: '#34D399',
            hud: '#22D3EE',
            prism: '#818CF8',
            bento: '#A78BFA',
            precision: '#F59E0B',
        };
        const cards = CARD_CATALOG.map((item) => {
            const selected = cardSettings.style === item.id;
            return (`<button type="button" class="agy-ctx-set-theme" data-agy-pick-style="${item.id}" data-selected="${selected}" title="${escapeHtml(item.tagline)}">` +
                `<span class="agy-ctx-set-dot" style="background:${dotColors[item.id]}"></span>` +
                `<span class="agy-ctx-set-tname">${item.name}</span>` +
                (selected ? `<span class="agy-ctx-set-check">✓</span>` : '') +
                `</button>`);
        }).join('');
        return (`<div class="agy-ctx-set-head">` +
            `<span class="agy-ctx-set-title">${GEAR_SVG}<span>Context Card</span></span>` +
            `<button type="button" class="agy-ctx-set-back" data-agy-action="settings-back">Done</button>` +
            `</div>` +
            `<div class="agy-ctx-set-body">` +
            `<div class="agy-ctx-set-sec">` +
            `<div class="agy-ctx-set-label">Style</div>` +
            `<div class="agy-ctx-set-themes">${cards}</div>` +
            `</div>` +
            `<div class="agy-ctx-set-sec">` +
            `<div class="agy-ctx-set-label">Layout &amp; Motion</div>` +
            `<div class="agy-ctx-set-group">` +
            `<div class="agy-ctx-set-row"><span>Width</span><div class="agy-ctx-set-width-pills">${[
                [344, 'Compact'],
                [364, 'Default'],
                [392, 'Wide'],
            ]
                .map(([w, lbl]) => `<button type="button" class="agy-ctx-set-width-pill" data-agy-pick-width="${w}" data-selected="${cardSettings.cardWidth === w}">${lbl}</button>`)
                .join('')}</div></div>` +
            `<div class="agy-ctx-set-range-row"><div class="agy-ctx-set-range-head"><span>Scale</span><span class="agy-ctx-set-range-val" data-agy-scale-val>${cardSettings.cardScale}%</span></div><input class="agy-ctx-set-range" type="range" min="65" max="105" step="5" value="${cardSettings.cardScale}" data-agy-setting="cardScale"></div>` +
            renderSwitchRow('Compact view', 'collapsed', cardCollapsed, 'Keep only the top summary visible') +
            renderSwitchRow('Animate on open', 'animateOnOpen', cardSettings.animateOnOpen) +
            `<div class="agy-ctx-set-range-row"><div class="agy-ctx-set-range-head"><span>Duration</span><span class="agy-ctx-set-range-val" data-agy-duration-val>${cardSettings.animDurationMs}ms</span></div><input class="agy-ctx-set-range" type="range" min="300" max="2000" step="50" value="${cardSettings.animDurationMs}" data-agy-setting="animDurationMs"></div>` +
            `<div class="agy-ctx-set-range-row"><div class="agy-ctx-set-range-head"><span>History bars</span><span class="agy-ctx-set-range-val" data-agy-bars-val>${cardSettings.historyBars}</span></div><input class="agy-ctx-set-range" type="range" min="8" max="24" step="2" value="${cardSettings.historyBars}" data-agy-setting="historyBars"></div>` +
            `</div></div>` +
            `<div class="agy-ctx-set-sec">` +
            `<div class="agy-ctx-set-label">Visibility</div>` +
            `<div class="agy-ctx-set-group">` +
            renderSwitchRow('Context history', 'showHistory', cardSettings.showHistory) +
            renderSwitchRow('Speed sparkline', 'showSparkline', cardSettings.showSparkline) +
            renderSwitchRow('Session stats', 'showSession', cardSettings.showSession) +
            renderSwitchRow('Token cost', 'showCost', cardSettings.showCost) +
            renderSwitchRow('Hide context bar', 'hidden', cardSettings.hidden, 'Hide the bar; click the hidden area or double-click to show again') +
            `</div></div>` +
            `<div class="agy-ctx-set-foot">` +
            `<span style="font-size:10.5px;color:#7C8496">Auto-saved · Dbl-click bar to hide</span>` +
            `<button type="button" class="agy-ctx-set-replay" data-agy-action="replay">Replay</button>` +
            `</div></div>`);
    };
    /* ── Unified Lockstep Open/Fill Animation Engine ────────────────────────── */
    const formatAnimatedNumber = (value, fmt, prefix, suffix, decimals) => {
        if (fmt === 'comma')
            return `${prefix}${Math.round(value).toLocaleString('en-US')}${suffix}`;
        if (fmt === 'compact')
            return `${prefix}${formatCompactTokens(Math.round(value))}${suffix}`;
        if (fmt === 'int')
            return `${prefix}${Math.round(value)}${suffix}`;
        if (fmt === 'speed')
            return `${prefix}${Math.round(value)} t/s${suffix}`;
        if (fmt === 'latency')
            return `${prefix}${formatLatency(Math.max(1, value))}${suffix}`;
        return `${prefix}${value.toFixed(decimals)}${suffix}`;
    };
    const runOpenAnimations = (pop, animate) => {
        cancelAnimations();
        if (!animate) {
            delete pop.dataset.animate;
            return;
        }
        delete pop.dataset.animate;
        void pop.offsetWidth;
        pop.dataset.animate = 'true';
        if (typeof requestAnimationFrame !== 'function')
            return;
        // Collect every numeric readout and chart track so all animate in exact lockstep 0 -> target.
        const countItems = Array.from(pop.querySelectorAll('[data-count-to]'))
            .map((el) => ({
            el,
            target: parseFloat(el.dataset.countTo || ''),
            fmt: el.dataset.countFmt || 'float',
            prefix: el.dataset.countPrefix || '',
            suffix: el.dataset.countSuffix || '',
            decimals: Number.isFinite(parseInt(el.dataset.countDecimals || '', 10))
                ? parseInt(el.dataset.countDecimals || '1', 10)
                : 1,
            finalText: el.dataset.countFinal || el.textContent || '',
        }))
            .filter((item) => Number.isFinite(item.target) && item.target > 0);
        const ringItems = Array.from(pop.querySelectorAll('[data-target-offset][data-start-offset]')).map((el) => ({
            el,
            start: parseFloat(el.dataset.startOffset || '0'),
            target: parseFloat(el.dataset.targetOffset || '0'),
        }));
        const hudNeedle = pop.querySelector('.agy-ctx-hud-needle[data-target-pct]');
        const hudNeedleTargetDeg = hudNeedle ? (Math.min(100, Math.max(0, parseFloat(hudNeedle.dataset.targetPct || '0'))) / 100) * 180 : 0;
        const widthItems = Array.from(pop.querySelectorAll('[data-target-width]')).map((el) => {
            const raw = el.dataset.targetWidth || '0%';
            const m = raw.match(/^([\d.]+)(.*)$/);
            return { el, target: m ? parseFloat(m[1]) : 0, unit: m ? m[2] : '%', raw };
        });
        const heightItems = Array.from(pop.querySelectorAll('[data-target-height]')).map((el) => {
            const raw = el.dataset.targetHeight || '0%';
            const m = raw.match(/^([\d.]+)(.*)$/);
            return { el, target: m ? parseFloat(m[1]) : 0, unit: m ? m[2] : '%', raw };
        });
        const pathItems = Array.from(pop.querySelectorAll('[data-target-path-len]')).map((el) => {
            const len = typeof el.getTotalLength === 'function' ? el.getTotalLength() : Number(el.dataset.targetPathLen || 340);
            return { el, len };
        });
        const applyFrame = (ease, finished) => {
            for (const item of countItems) {
                item.el.textContent = finished
                    ? item.finalText
                    : formatAnimatedNumber(item.target * ease, item.fmt, item.prefix, item.suffix, item.decimals);
            }
            for (const item of ringItems) {
                const cur = finished ? item.target : item.start + (item.target - item.start) * ease;
                item.el.style.transition = finished ? '' : 'none';
                item.el.setAttribute('stroke-dashoffset', cur.toFixed(2));
            }
            if (hudNeedle) {
                hudNeedle.style.transition = finished ? '' : 'none';
                hudNeedle.style.transformOrigin = '80px 78px';
                hudNeedle.style.transform = `rotate(${(hudNeedleTargetDeg * ease).toFixed(2)}deg)`;
            }
            for (const item of widthItems) {
                item.el.style.transition = finished ? '' : 'none';
                item.el.style.width = finished ? item.raw : `${(item.target * ease).toFixed(2)}${item.unit}`;
            }
            for (const item of heightItems) {
                item.el.style.transition = finished ? '' : 'none';
                item.el.style.height = finished ? item.raw : `${(item.target * ease).toFixed(2)}${item.unit}`;
            }
            for (const item of pathItems) {
                item.el.style.transition = finished ? '' : 'none';
                item.el.style.strokeDasharray = String(item.len);
                item.el.style.strokeDashoffset = finished ? '0' : (item.len * (1 - ease)).toFixed(2);
            }
        };
        const duration = cardSettings.animDurationMs;
        let startAt;
        const step = (now) => {
            if (!pop.isConnected)
                return;
            if (startAt === undefined)
                startAt = now;
            const t = Math.min(1, (now - startAt) / duration);
            const ease = 1 - Math.pow(1 - t, 3);
            applyFrame(ease, t >= 1);
            if (t < 1) {
                activeAnimRafs.push(requestAnimationFrame(step));
            }
        };
        activeAnimRafs.push(requestAnimationFrame(step));
    };
    const FIT_TEXT_SELECTOR = '.agy-ctx-obs-row-v,.agy-ctx-obs-used,.agy-ctx-hud-tile-val,.agy-ctx-hud-foot-v,.agy-ctx-hud-tokens,' +
        '.agy-ctx-prism-pill-val,.agy-ctx-prism-pill-sub,.agy-ctx-prism-foot-val,.agy-ctx-prism-leg-val,' +
        '.agy-ctx-bento-mini-val,.agy-ctx-bento-session-val,.agy-ctx-bento-cache-meta,.agy-ctx-prec-val,.agy-ctx-prec-tokens';
    /** Shrinks any overflowing readout text proportionally so it fits cleanly inside its container without expanding card width. */
    const fitCardText = (pop) => {
        if (typeof window.getComputedStyle !== 'function')
            return;
        const nodes = pop.querySelectorAll(FIT_TEXT_SELECTOR);
        for (const el of Array.from(nodes)) {
            el.style.fontSize = '';
            const cw = el.clientWidth;
            const sw = el.scrollWidth;
            if (cw <= 0 || sw <= cw + 1)
                continue;
            const basePx = parseFloat(window.getComputedStyle(el).fontSize);
            if (!Number.isFinite(basePx) || basePx <= 8.5)
                continue;
            const nextPx = Math.max(8.5, Math.floor((basePx * (cw / sw) * 0.96) * 10) / 10);
            if (nextPx < basePx)
                el.style.fontSize = `${nextPx}px`;
        }
    };
    const positionPopover = (pop, ring) => {
        const r = ring.getBoundingClientRect();
        const pr = pop.getBoundingClientRect();
        const preferredLeft = r.left > window.innerWidth / 2 ? r.right - pr.width : r.left;
        const left = Math.max(8, Math.min(window.innerWidth - pr.width - 8, preferredLeft));
        const top = Math.max(8, r.top - pr.height - 6);
        pop.style.left = `${left}px`;
        pop.style.top = `${top}px`;
    };
    const wirePopoverInteractions = (pop, state) => {
        pop.addEventListener('pointerenter', () => cancelHideTimer());
        pop.addEventListener('pointerleave', (event) => {
            if (hideSettingsOnLeave) {
                hideSettingsOnLeave = false;
                hidePopover();
                return;
            }
            if (popoverPinned || settingsOpen)
                return;
            const related = event.relatedTarget;
            if (related && state.ring.contains(related))
                return;
            scheduleHidePopover(180);
        });
        pop.addEventListener('mousedown', (event) => event.stopPropagation());
        pop.addEventListener('click', (event) => {
            event.stopPropagation();
            const target = event.target;
            if (!target)
                return;
            const styleBtn = target.closest('[data-agy-pick-style]');
            if (styleBtn) {
                const nextStyle = styleBtn.dataset.agyPickStyle;
                if (validStyle(nextStyle)) {
                    persistCardSettings({ style: nextStyle });
                    settingsOpen = false;
                    showPopover(state, true);
                }
                return;
            }
            const widthBtn = target.closest('[data-agy-pick-width]');
            if (widthBtn) {
                const w = Number(widthBtn.dataset.agyPickWidth);
                if (Number.isFinite(w) && w >= 320 && w <= 440) {
                    persistCardSettings({ cardWidth: w });
                    pop.style.width = `${w}px`;
                    for (const b of Array.from(pop.querySelectorAll('[data-agy-pick-width]'))) {
                        b.dataset.selected = String(Number(b.dataset.agyPickWidth) === w);
                    }
                    positionPopover(pop, state.ring);
                }
                return;
            }
            const actionBtn = target.closest('[data-agy-action]');
            if (!actionBtn)
                return;
            const action = actionBtn.dataset.agyAction;
            if (action === 'settings') {
                settingsOpen = !settingsOpen;
                if (settingsOpen)
                    popoverPinned = true;
                showPopover(state, !settingsOpen);
            }
            else if (action === 'settings-back') {
                settingsOpen = false;
                showPopover(state, true);
            }
            else if (action === 'replay') {
                settingsOpen = false;
                showPopover(state, true);
            }
            else if (action === 'collapse') {
                cardCollapsed = !cardCollapsed;
                pop.dataset.collapsed = String(cardCollapsed);
                persistCardSettings({ collapsed: cardCollapsed });
                positionPopover(pop, state.ring);
            }
        });
        pop.addEventListener('input', (event) => {
            const input = event.target?.closest('input[data-agy-setting]');
            if (!input)
                return;
            const key = input.dataset.agySetting;
            const val = Number(input.value);
            if (!Number.isFinite(val))
                return;
            if (key === 'animDurationMs') {
                const readout = pop.querySelector('[data-agy-duration-val]');
                if (readout)
                    readout.textContent = `${val}ms`;
            }
            else if (key === 'historyBars') {
                const readout = pop.querySelector('[data-agy-bars-val]');
                if (readout)
                    readout.textContent = `${val}`;
            }
            else if (key === 'cardScale') {
                const readout = pop.querySelector('[data-agy-scale-val]');
                if (readout)
                    readout.textContent = `${val}%`;
            }
        });
        pop.addEventListener('change', (event) => {
            const input = event.target?.closest('input[data-agy-setting]');
            if (!input)
                return;
            const key = input.dataset.agySetting;
            if (key === 'animDurationMs') {
                const val = Math.min(2500, Math.max(250, Math.round(Number(input.value) || 1150)));
                persistCardSettings({ animDurationMs: val });
            }
            else if (key === 'historyBars') {
                const val = Math.min(24, Math.max(8, Math.round(Number(input.value) || 14)));
                persistCardSettings({ historyBars: val });
            }
            else if (key === 'cardScale') {
                const val = Math.min(105, Math.max(65, Math.round(Number(input.value) || 100)));
                persistCardSettings({ cardScale: val });
            }
            else if (key === 'collapsed') {
                cardCollapsed = input.checked;
                pop.dataset.collapsed = String(cardCollapsed);
                persistCardSettings({ collapsed: cardCollapsed });
            }
            else if (key === 'hidden') {
                const nextHidden = input.checked;
                persistCardSettings({ hidden: nextHidden });
                if (nextHidden) {
                    popoverPinned = false;
                    hideSettingsOnLeave = true;
                }
                else {
                    hideSettingsOnLeave = false;
                }
            }
            else if (key === 'animateOnOpen' || key === 'showHistory' || key === 'showSparkline' || key === 'showSession' || key === 'showCost') {
                persistCardSettings({ [key]: input.checked });
            }
        });
        // Interactive history scrubbing (Obsidian bars & Prism wave points) and floating cache tooltip
        pop.addEventListener('pointerover', (event) => {
            const target = event.target;
            if (!target)
                return;
            const cachePill = target.closest('.agy-ctx-cache-pill');
            if (cachePill) {
                const tipText = cachePill.querySelector('.agy-ctx-cache-tip')?.textContent?.trim() || '';
                if (tipText)
                    showFloatTip(cachePill, tipText);
                return;
            }
            const obsCol = target.closest('.agy-ctx-obs-bar-col');
            if (obsCol) {
                const tip = pop.querySelector('.agy-ctx-obs-hist-tip');
                if (tip) {
                    const idx = Number(obsCol.dataset.histIdx || 0);
                    const total = Math.max(1, Number(obsCol.dataset.histTotal || 1));
                    tip.textContent = obsCol.dataset.histLabel || `${obsCol.dataset.histPct || '0.0'}%`;
                    tip.style.left = `${Math.max(22, Math.min(78, ((idx + 0.5) / total) * 100)).toFixed(1)}%`;
                }
                return;
            }
            const histItem = target.closest('[data-hist-label]');
            if (histItem) {
                const scope = histItem.closest('.agy-ctx-hud-history, .agy-ctx-bento-history, .agy-ctx-prec-hist-bars');
                const tip = scope?.querySelector('.agy-ctx-hist-tip');
                if (tip) {
                    const idx = Number(histItem.dataset.histIdx || 0);
                    const total = Math.max(1, Number(histItem.dataset.histTotal || 1));
                    tip.textContent = histItem.dataset.histLabel || '';
                    tip.style.left = `${Math.max(22, Math.min(78, ((idx + 0.5) / total) * 100)).toFixed(1)}%`;
                    tip.dataset.visible = 'true';
                }
                return;
            }
            const prismPt = target.closest('.agy-ctx-prism-wave-pt');
            if (prismPt) {
                const tip = pop.querySelector('.agy-ctx-prism-wave-tip');
                if (tip) {
                    tip.textContent = prismPt.dataset.waveLabel || `${prismPt.dataset.waveTurn || ''} · ${prismPt.dataset.wavePct || ''}`;
                    const cx = Number(prismPt.getAttribute('cx') || 158);
                    tip.style.left = `${Math.max(22, Math.min(78, (cx / 316) * 100)).toFixed(1)}%`;
                    tip.dataset.visible = 'true';
                }
            }
        });
        pop.addEventListener('pointerout', (event) => {
            const target = event.target;
            const related = event.relatedTarget;
            const leftCachePill = target?.closest('.agy-ctx-cache-pill');
            if (leftCachePill && (!related || !leftCachePill.contains(related))) {
                hideFloatTip();
            }
            if (target?.closest('[data-hist-label]')) {
                const scope = target.closest('.agy-ctx-hud-history, .agy-ctx-bento-history, .agy-ctx-prec-hist-bars');
                const tip = scope?.querySelector('.agy-ctx-hist-tip');
                if (tip)
                    delete tip.dataset.visible;
            }
            if (target?.closest('.agy-ctx-prism-wave-pt')) {
                const tip = pop.querySelector('.agy-ctx-prism-wave-tip');
                if (tip)
                    delete tip.dataset.visible;
            }
        });
    };
    const showPopover = (state, playAnimation = false) => {
        cancelHideTimer();
        if (!settingsLoaded)
            syncDisplaySettings();
        const reuse = Boolean(activePopover && activePopover.isConnected && activePopoverState === state);
        if (!reuse) {
            hidePopover();
            lastCardMarkup = '';
        }
        const vm = buildViewModel(state);
        const pop = reuse ? activePopover : document.createElement('div');
        if (!reuse) {
            pop.className = 'agy-ctx-popover';
            wirePopoverInteractions(pop, state);
        }
        pop.style.width = `${cardSettings.cardWidth}px`;
        pop.style.scale = !settingsOpen && cardSettings.cardScale !== 100 ? String(cardSettings.cardScale / 100) : '';
        pop.dataset.cardStyle = cardSettings.style;
        pop.dataset.collapsed = String(cardCollapsed);
        if (settingsOpen) {
            pop.dataset.settingsOpen = 'true';
            delete pop.dataset.animate;
            lastCardMarkup = '';
            pop.innerHTML = renderSettingsPanel();
        }
        else {
            delete pop.dataset.settingsOpen;
            pop.dataset.usageLevel = vm.level === 'danger' ? 'crit' : vm.level === 'warn' ? 'warn' : 'low';
            pop.dataset.tone = vm.level;
            pop.dataset.level = vm.level === 'ok' ? 'normal' : vm.level;
            const nextMarkup = cardSettings.style === 'hud'
                ? renderHudCard(vm)
                : cardSettings.style === 'prism'
                    ? renderPrismCard(vm)
                    : cardSettings.style === 'bento'
                        ? renderBentoCard(vm)
                        : cardSettings.style === 'precision'
                            ? renderPrecisionCard(vm)
                            : renderObsidianCard(vm);
            if (reuse && !playAnimation && nextMarkup === lastCardMarkup) {
                return;
            }
            if (reuse && !playAnimation) {
                // Never re-trigger CSS @keyframes (e.g. bottom history bars) on 5s background polling updates.
                delete pop.dataset.animate;
            }
            lastCardMarkup = nextMarkup;
            pop.innerHTML = nextMarkup;
        }
        if (!reuse)
            document.body.append(pop);
        activePopover = pop;
        activePopoverState = state;
        if (!settingsOpen)
            fitCardText(pop);
        positionPopover(pop, state.ring);
        if (!settingsOpen && (playAnimation || !reuse)) {
            runOpenAnimations(pop, cardSettings.animateOnOpen);
        }
        if (cacheClockTimer !== undefined) {
            clearTimeout(cacheClockTimer);
            cacheClockTimer = undefined;
        }
        if (!settingsOpen && vm.cacheLive && vm.cacheWarmUntilMs !== undefined) {
            const remMs = Math.max(0, vm.cacheWarmUntilMs - Date.now());
            const nextStepMs = remMs > 60000 ? (remMs % 60000) || 60000 : remMs;
            cacheClockTimer = setTimeout(() => {
                cacheClockTimer = undefined;
                if (activePopover && activePopoverState === state && activePopover.isConnected) {
                    showPopover(state, false);
                    render(state);
                }
            }, Math.max(50, nextStepMs + 100));
        }
    };
    const onDocumentPointerDown = (event) => {
        if (!activePopover)
            return;
        const target = event.target;
        if (target && (activePopover.contains(target) || activePopoverState?.ring.contains(target)))
            return;
        hidePopover();
    };
    const onDocumentKeyDown = (event) => {
        if (event.key === 'Escape' && activePopover)
            hidePopover();
    };
    document.addEventListener('pointerdown', onDocumentPointerDown, true);
    document.addEventListener('keydown', onDocumentKeyDown, true);
    function render(state) {
        const { usage, target, ring } = state;
        const limit = usage?.maxTokens;
        const actual = usage?.source === 'actual' && typeof usage.actualTokens === 'number' && Number.isFinite(usage.actualTokens);
        const known = actual || (typeof usage?.currentTokens === 'number' && Number.isFinite(usage.currentTokens));
        const count = actual ? usage.actualTokens : known ? usage.currentTokens : 0;
        const untilCompact = usage?.tokensUntilCompaction;
        let description = actual
            ? `Actual context: ${count.toLocaleString('en-US')} tokens (includes system prompt, tools and images)`
            : known
                ? `Visible transcript estimate: ~${count.toLocaleString('en-US')} tokens`
                : 'Context usage unavailable';
        if (limit)
            description += ` / ${limit.toLocaleString('en-US')} context limit (${usage?.limitSource === 'configured'
                ? 'configured'
                : usage?.limitSource === 'native-catalog'
                    ? 'model catalog'
                    : 'public catalog'})`;
        if (typeof untilCompact === 'number') {
            description += ` · ${untilCompact.toLocaleString('en-US')} tokens remaining before compact`;
        }
        if (actual) {
            if (typeof usage?.overheadTokens === 'number')
                description += ` · ${usage.overheadTokens.toLocaleString('en-US')} tokens for system prompt, tools and images`;
            if (typeof usage?.actualCachedTokens === 'number')
                description += ` · ${usage.actualCachedTokens.toLocaleString('en-US')} of the last prompt was cached`;
        }
        else if (known) {
            description += '. Hidden prompts, tool definitions and images are not included; actual usage can be higher.';
        }
        const speed = formatSpeed(usage?.tokensPerSecond);
        if (speed)
            description += ` · last generation ${speed}${typeof usage?.ttftMs === 'number' ? ` (first token ${formatLatency(usage.ttftMs)})` : ''}`;
        if (!target.conversationId)
            description += ' The open conversation could not be identified.';
        if (!limit)
            description += ' Click to look up the model limit in the public catalog.';
        // Never set `ring.title` so Chromium does not show a native text tooltip over the floating card.
        if (ring.hasAttribute('title'))
            ring.removeAttribute('title');
        if (ring.getAttribute('aria-label') !== description) {
            ring.setAttribute('aria-label', description);
        }
        if (ring.dataset.agyContextSource !== String(usage?.source || 'unavailable'))
            ring.dataset.agyContextSource = String(usage?.source || 'unavailable');
        const fraction = known && limit ? Math.max(0, Math.min(1, count / limit)) : 0;
        const strokeColor = known && limit ? usageAccent(fraction, typeof untilCompact === 'number' && untilCompact <= 0) : 'currentColor';
        const circ = 37.7;
        const pillLabel = known
            ? `${actual ? '' : '~'}${formatCompactTokens(count)}${limit ? ` / ${formatCompactTokens(limit)}` : ''}${speed ? ` · ${speed}` : ''}`
            : '?';
        let pillCacheIcon = '';
        if (typeof usage?.promptCacheWarmUntil === 'number' && Number.isFinite(usage.promptCacheWarmUntil)) {
            const isLive = Date.now() < usage.promptCacheWarmUntil;
            pillCacheIcon = `<span class="agy-ctx-ring-cache-ico" data-cache-state="${isLive ? 'live' : 'cold'}" style="color:${isLive ? '#FB923C' : '#38BDF8'}">${isLive ? FLAME_SVG.replace('<svg ', '<svg width="11" height="11" ') : SNOWFLAKE_SVG.replace('<svg ', '<svg width="11" height="11" ')}</span>`;
        }
        else if (usage?.cacheState === 'warm' || usage?.cacheState === 'cold') {
            const isLive = usage.cacheState === 'warm';
            pillCacheIcon = `<span class="agy-ctx-ring-cache-ico" data-cache-state="${isLive ? 'live' : 'cold'}" style="color:${isLive ? '#FB923C' : '#38BDF8'}">${isLive ? FLAME_SVG.replace('<svg ', '<svg width="11" height="11" ') : SNOWFLAKE_SVG.replace('<svg ', '<svg width="11" height="11" ')}</span>`;
        }
        const html = `<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">` +
            `<circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" opacity=".22" stroke-width="2"/>` +
            `<circle cx="8" cy="8" r="6" fill="none" stroke="${strokeColor}" stroke-width="2" stroke-linecap="round" transform="rotate(-90 8 8)" stroke-dasharray="${circ}" stroke-dashoffset="${(circ * (1 - fraction)).toFixed(2)}"/>` +
            `</svg><span>${pillLabel}</span>${pillCacheIcon}`;
        if (ring.innerHTML !== html)
            ring.innerHTML = html;
        const findPermissionButton = () => {
            const searchRoot = target.scope || state.composer;
            const candidates = Array.from(searchRoot.querySelectorAll('button,[role="button"]'));
            for (const btn of candidates) {
                if (btn === target.trigger || btn === ring || !visible(btn) || btn.closest('[data-agy-context-ring],.agy-ctx-popover'))
                    continue;
                const testId = (btn.getAttribute('data-testid') || '').toLowerCase();
                const aria = (btn.getAttribute('aria-label') || '').toLowerCase();
                const label = text(btn);
                if (/permission|security-preset|approval|execution|policy/.test(testId) ||
                    /permission|security|approval|execution|turbo|auto-run|review policy/.test(aria) ||
                    /^(Turbo|Auto|Default|Review|Ask|Off|Manual|Safe|Agent-driven|Always Proceed|Request Review)$/i.test(label)) {
                    return btn;
                }
            }
            return null;
        };
        const permBtn = findPermissionButton();
        if (permBtn && permBtn.parentElement) {
            if (!permBtn.parentElement.hasAttribute('data-agy-context-toolbar')) {
                permBtn.parentElement.setAttribute('data-agy-context-toolbar', '');
            }
            toolbarParents.add(permBtn.parentElement);
            if (permBtn.previousElementSibling !== ring)
                permBtn.insertAdjacentElement('beforebegin', ring);
        }
        else {
            const parent = target.trigger.parentElement;
            if (parent) {
                if (!parent.hasAttribute('data-agy-context-toolbar'))
                    parent.setAttribute('data-agy-context-toolbar', '');
                toolbarParents.add(parent);
            }
            if (target.trigger.nextElementSibling !== ring)
                target.trigger.insertAdjacentElement('afterend', ring);
        }
    }
    let lastAnnotatedCustomErrAt = 0;
    const annotateCustomErrorBanners = (err) => {
        if (!err?.message || Date.now() - err.at > 90000)
            return;
        try {
            const candidates = document.querySelectorAll('button, div, span, p');
            for (const el of Array.from(candidates)) {
                if (el.childElementCount > 3)
                    continue;
                const text = (el.textContent || '').trim();
                if (text.length < 30 ||
                    text.length > 140 ||
                    !/Agent execution terminated due to error\./i.test(text)) {
                    continue;
                }
                const host = el.closest('button') || el;
                if (host.dataset.agyCustomErrAnnotated === '1')
                    continue;
                if (host.nextElementSibling?.classList.contains('agy-custom-err-detail')) {
                    host.dataset.agyCustomErrAnnotated = '1';
                    continue;
                }
                if (lastAnnotatedCustomErrAt && err.at < lastAnnotatedCustomErrAt)
                    continue;
                host.dataset.agyCustomErrAnnotated = '1';
                const detail = document.createElement('div');
                detail.className = 'agy-custom-err-detail';
                detail.textContent = err.message;
                detail.title = `${err.provider} · ${err.model} (HTTP ${err.status})`;
                host.insertAdjacentElement('afterend', detail);
                lastAnnotatedCustomErrAt = err.at;
            }
        }
        catch {
            /* DOM annotation is best-effort. */
        }
    };
    async function request(state, force = false) {
        if (stopped || states.get(state.composer) !== state)
            return;
        if (state.inFlight) {
            if (force)
                state.queued = true;
            return;
        }
        if (!force && Date.now() - state.lastRequest < 3000)
            return;
        const requested = state.target;
        const discoverLimit = state.discover;
        state.discover = false;
        state.inFlight = true;
        state.lastRequest = Date.now();
        try {
            const usage = await electron_1.ipcRenderer.invoke('storage:get-chat-context-usage', {
                conversationId: requested.conversationId,
                modelName: requested.modelName,
                discoverLimit,
            });
            const current = readTarget(state.composer);
            if (stopped || !current || states.get(state.composer) !== state)
                return;
            if (current.key !== requested.key) {
                state.target = current;
                state.usage = undefined;
                state.lastRequest = 0;
                state.queued = true;
                render(state);
                return;
            }
            if (usage.conversationId && usage.conversationId !== requested.conversationId)
                return;
            if (usage.lastCustomError && usage.lastCustomError.message) {
                annotateCustomErrorBanners(usage.lastCustomError);
            }
            state.target = current;
            if (typeof usage.maxTokens === 'number' && Number.isSafeInteger(usage.maxTokens) && usage.maxTokens > 0) {
                if (usage.limitSource === 'public-catalog')
                    limits.set(requested.modelName, { maxTokens: usage.maxTokens, limitSource: usage.limitSource, expires: Date.now() + 300000 });
            }
            else {
                const cached = limits.get(requested.modelName);
                if (cached && Date.now() < cached.expires)
                    Object.assign(usage, { maxTokens: cached.maxTokens, limitSource: cached.limitSource });
            }
            if (usage.conversationId && typeof usage.compactions === 'number') {
                const currentCount = usage.actualTokens ?? usage.currentTokens;
                const prev = seenCompactions.get(usage.conversationId);
                if (prev && usage.compactions > prev.count && Date.now() - lastRealtimeToastAt > 20000) {
                    const detail = typeof prev.tokens === 'number' && typeof currentCount === 'number' && prev.tokens > currentCount
                        ? `Context freed: ${formatCompactTokens(prev.tokens)} → ${formatCompactTokens(currentCount)} tokens`
                        : 'Earlier messages were summarized to free context space.';
                    showCompactToast(`Context compacted (#${usage.compactions})`, detail, state.ring);
                }
                seenCompactions.set(usage.conversationId, { count: usage.compactions, tokens: currentCount });
            }
            state.usage = usage;
            render(state);
            if (activePopover && activePopoverState === state && state.ring.isConnected && !settingsOpen) {
                showPopover(state, false);
            }
        }
        catch {
            const current = readTarget(state.composer);
            if (states.get(state.composer) === state && current && current.key === requested.key) {
                state.usage = undefined;
                render(state);
                if (activePopover && activePopoverState === state && state.ring.isConnected && !settingsOpen) {
                    showPopover(state, false);
                }
            }
        }
        finally {
            state.inFlight = false;
            if (state.queued && !stopped && states.get(state.composer) === state) {
                state.queued = false;
                void request(state, true);
            }
        }
    }
    function refresh(force = false) {
        if (stopped)
            return;
        if (!namesPending && Date.now() - namesAt > 30000) {
            namesAt = Date.now();
            namesPending = true;
            void electron_1.ipcRenderer.invoke('storage:get-custom-models').then((models) => {
                customNames = Array.isArray(models) ? models.flatMap((model) => [model.displayName, model.name])
                    .filter((name) => typeof name === 'string').map((name) => name.toLowerCase()) : [];
                schedule();
            }).catch(() => { }).finally(() => { namesPending = false; });
        }
        const targets = new Map();
        const triggers = new Set();
        for (const composer of composers()) {
            const target = readTarget(composer);
            if (target && !triggers.has(target.trigger)) {
                targets.set(composer, target);
                triggers.add(target.trigger);
            }
        }
        for (const parent of toolbarParents) {
            if (!parent.isConnected)
                toolbarParents.delete(parent);
        }
        for (const [composer, state] of states) {
            if (!targets.has(composer)) {
                if (activePopoverState === state)
                    hidePopover();
                state.ring.remove();
                states.delete(composer);
            }
        }
        for (const [composer, target] of targets) {
            let state = states.get(composer);
            let changed = false;
            if (!state) {
                const ring = document.createElement('button');
                ring.type = 'button';
                ring.dataset.agyContextRing = '';
                ring.dataset.agyHidden = cardSettings.hidden ? '1' : '0';
                ring.className = 'agy-context-usage';
                ring.style.flex = '0 0 auto';
                state = { composer, target, ring, inFlight: false, queued: false, discover: false, lastRequest: 0 };
                const ownState = state;
                ring.addEventListener('dblclick', (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    const nextHidden = !cardSettings.hidden;
                    persistCardSettings({ hidden: nextHidden });
                    if (nextHidden) {
                        hidePopover();
                    }
                    else {
                        showPopover(ownState, true);
                    }
                });
                ring.addEventListener('click', (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    if (cardSettings.hidden) {
                        persistCardSettings({ hidden: false });
                        showPopover(ownState, true);
                        return;
                    }
                    if (!ownState.usage?.maxTokens) {
                        ownState.discover = true;
                        void request(ownState, true);
                        return;
                    }
                    if (activePopover && activePopoverState === ownState && popoverPinned) {
                        hidePopover();
                    }
                    else {
                        popoverPinned = true;
                        showPopover(ownState, true);
                    }
                });
                ring.addEventListener('pointerenter', () => {
                    if (cardSettings.hidden)
                        return;
                    cancelHideTimer();
                    if (activePopover && activePopoverState === ownState)
                        return;
                    showPopover(ownState, true);
                });
                ring.addEventListener('pointerleave', (event) => {
                    if (popoverPinned || settingsOpen)
                        return;
                    const pe = event;
                    const related = pe.relatedTarget;
                    if (related && activePopover?.contains(related))
                        return;
                    // Real pointer movement uses a short bridge timer so moving up into the floating card never drops it;
                    // synthetic events without coordinates close immediately.
                    if (typeof pe.clientY === 'number' && pe.clientY > 0)
                        scheduleHidePopover(220);
                    else
                        hidePopover();
                });
                ring.addEventListener('focus', () => {
                    if (activePopover && activePopoverState === ownState)
                        return;
                    showPopover(ownState, true);
                });
                ring.addEventListener('blur', (event) => {
                    if (popoverPinned || settingsOpen)
                        return;
                    const related = event.relatedTarget;
                    if (related && activePopover?.contains(related))
                        return;
                    hidePopover();
                });
                ring.addEventListener('mousedown', (event) => event.stopPropagation());
                states.set(composer, state);
                changed = true;
            }
            else if (state.target.key !== target.key) {
                state.usage = undefined;
                state.lastRequest = 0;
                changed = true;
            }
            state.target = target;
            render(state);
            void request(state, force || changed);
        }
    }
    function schedule() {
        if (stopped || debounce)
            return;
        debounce = setTimeout(() => { debounce = undefined; refresh(); }, 100);
    }
    const observer = new MutationObserver((records) => {
        if (records.some((record) => !(record.target instanceof Element && record.target.closest('[data-agy-context-ring], .agy-ctx-popover'))))
            schedule();
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true,
        attributeFilter: ['class', 'hidden', 'aria-hidden', 'data-conversation-id', 'data-cascade-id'] });
    const focus = () => { syncDisplaySettings(); refresh(true); };
    const route = () => refresh(true);
    window.addEventListener('focus', focus);
    window.addEventListener('popstate', route);
    window.addEventListener('hashchange', route);
    const poll = setInterval(() => refresh(), 5000);
    window.addEventListener('pagehide', () => {
        stopped = true;
        observer.disconnect();
        if (debounce)
            clearTimeout(debounce);
        clearInterval(poll);
        window.removeEventListener('focus', focus);
        window.removeEventListener('popstate', route);
        window.removeEventListener('hashchange', route);
        document.removeEventListener('pointerdown', onDocumentPointerDown, true);
        document.removeEventListener('keydown', onDocumentKeyDown, true);
        hidePopover();
        if (toastTimer)
            clearTimeout(toastTimer);
        activeToast?.remove();
        if (typeof electron_1.ipcRenderer.removeListener === 'function') {
            electron_1.ipcRenderer.removeListener('agy:compaction-event', onRealtimeCompaction);
        }
        for (const state of states.values())
            state.ring.remove();
        states.clear();
        for (const parent of toolbarParents)
            parent.removeAttribute('data-agy-context-toolbar');
        toolbarParents.clear();
        style.remove();
    }, { once: true });
    refresh();
});
//# sourceMappingURL=contextUsagePreload.js.map