import type { CustomModel } from '../proxy';
import { cleanModelDisplayName } from './modelHealth';

const EFFORT_PARENS_RE = /\s*\((?:low|medium|high|xhigh|minimal|extra|max)\)\s*$/iu;
const EFFORT_WORDS = new Set(['low', 'medium', 'high', 'xhigh', 'minimal', 'extra', 'max', 'default']);

export interface CustomProviderLookupEntry {
  providerName: string;
}

export function inferCustomProviderName(model: Pick<CustomModel, 'name' | 'displayName' | 'provider' | 'providerName'>): string {
  const explicit = (model.providerName || '').trim();
  if (explicit) return explicit;
  const clean = cleanModelDisplayName(model.displayName || model.name);
  const matches = Array.from(clean.matchAll(/\(([^()]+)\)/g));
  for (let i = matches.length - 1; i >= 0; i--) {
    const candidate = matches[i][1].trim();
    if (candidate && !EFFORT_WORDS.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  return model.provider || 'custom';
}

export function normalizeModelLookupKey(label: string): string {
  return cleanModelDisplayName(label).replace(EFFORT_PARENS_RE, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

export function buildCustomProviderMap(models: CustomModel[]): Record<string, CustomProviderLookupEntry> {
  const map: Record<string, CustomProviderLookupEntry> = {};
  for (const model of models) {
    if (model.enabled === false) continue;
    const providerName = inferCustomProviderName(model);
    const clean = cleanModelDisplayName(model.displayName || model.name);
    const base = clean.replace(EFFORT_PARENS_RE, '').trim();
    for (const key of [clean, base, model.name]) {
      const normalized = normalizeModelLookupKey(key);
      if (normalized) {
        map[normalized] = { providerName };
      }
    }
  }
  return map;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

interface ExtractedIdentifiers {
  reactVar: string;
  itemComp: string;
  menuItemComp: string;
  groupComp: string;
  subComp: string;
  subTriggerComp: string;
  subContentComp: string;
  separatorComp: string;
  j0cFullMatch: string;
  j0cVar: string;
  contextHook: string;
  scrollHook: string;
  scrollContainerComp: string;
  loadingComp: string;
  refreshComp: string;
  customSectionComp: string;
  effortParserFn: string | null;
}

function extractEnclosingArrowVar(source: string, anchorIdx: number): { varName: string; fullMatch: string; start: number } | null {
  // Walk backward from anchorIdx to find the nearest `var <Name>=(...) => {` at brace depth 0.
  const searchStart = Math.max(0, anchorIdx - 2500);
  const before = source.slice(searchStart, anchorIdx);
  const headerRe = /var ([A-Za-z0-9_$]+)=\([^)]*\)=>\{/g;
  const candidates: Array<{ varName: string; absStart: number; braceIdx: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = headerRe.exec(before)) !== null) {
    candidates.push({
      varName: m[1],
      absStart: searchStart + m.index,
      braceIdx: searchStart + m.index + m[0].length - 1,
    });
  }
  // Try candidates from closest to anchorIdx outward; pick the first whose balanced `{...}` encloses anchorIdx.
  for (let c = candidates.length - 1; c >= 0; c--) {
    const { varName, absStart, braceIdx } = candidates[c];
    let depth = 0;
    let inStr: string | null = null;
    let esc = false;
    let endIdx = -1;
    const limit = Math.min(source.length, braceIdx + 12000);
    for (let i = braceIdx; i < limit; i++) {
      const ch = source[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === inStr) inStr = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        inStr = ch;
        continue;
      }
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          endIdx = i + 1;
          if (source[endIdx] === ';') endIdx++;
          break;
        }
      }
    }
    if (endIdx > anchorIdx) {
      return { varName, fullMatch: source.slice(absStart, endIdx), start: absStart };
    }
  }
  return null;
}

function extractMainJsIdentifiers(source: string): ExtractedIdentifiers | null {
  // Match group list renderer (i0c / oRd): tolerant of className changes
  const groupMatch = source.match(
    /var ([A-Za-z0-9_$]+)=\(\{group:[A-Za-z0-9_$]+\}\)=>([A-Za-z0-9_$]+)\.createElement\("div",\{[^}]*\},[A-Za-z0-9_$]+\.options\.map\([A-Za-z0-9_$]+=>\2\.createElement\(([A-Za-z0-9_$]+),\{key:[A-Za-z0-9_$]+\.label,model:[A-Za-z0-9_$]+\}\)\)\);/,
  );
  if (!groupMatch) return null;

  const [, groupComp, reactVar, itemComp] = groupMatch;
  const escapedReactVar = escapeRegExp(reactVar);

  // Look back up to 4500 chars before groupComp for GW, HW, yW, zW inside h0c/nRd
  const groupIdx = groupMatch.index ?? 0;
  const h0cSlice = source.slice(Math.max(0, groupIdx - 4500), groupIdx);
  const subMatch = h0cSlice.match(
    new RegExp(
      `${escapedReactVar}\\.createElement\\(([A-Za-z0-9_$]+),\\{title:[A-Za-z0-9_$.]+\\.base\\},\\s*${escapedReactVar}\\.createElement\\(([A-Za-z0-9_$]+),\\{selected:[A-Za-z0-9_$.]+,disabled:[A-Za-z0-9_$.]+`,
    ),
  );
  const contentMatch = h0cSlice.match(
    new RegExp(`${escapedReactVar}\\.createElement\\(([A-Za-z0-9_$]+),\\{side:"right",\\s*align:"start"`),
  );
  const menuItemMatch = h0cSlice.match(
    new RegExp(`${escapedReactVar}\\.createElement\\(([A-Za-z0-9_$]+),\\s*\\{"data-testid":"model-selector-item"`),
  );
  if (!subMatch || !contentMatch || !menuItemMatch) return null;

  const [, subComp, subTriggerComp] = subMatch;
  const [, subContentComp] = contentMatch;
  const [, menuItemComp] = menuItemMatch;

  // Locate the enclosing Model Selector component after groupComp using stable data-testid anchors + brace balancing.
  const searchWindowEnd = Math.min(source.length, groupIdx + 8500);
  let headerIdx = source.indexOf('"model-selector-header"', groupIdx);
  let extractedFn: { varName: string; fullMatch: string; start: number } | null = null;
  while (headerIdx >= 0 && headerIdx < searchWindowEnd) {
    const candidate = extractEnclosingArrowVar(source, headerIdx);
    if (candidate && candidate.fullMatch.includes('isModelListLoading:') && candidate.fullMatch.includes('refreshModels:')) {
      extractedFn = candidate;
      break;
    }
    headerIdx = source.indexOf('"model-selector-header"', headerIdx + 20);
  }
  if (!extractedFn) return null;

  const j0cFullMatch = extractedFn.fullMatch;
  const j0cVar = extractedFn.varName;

  // Independently extract hooks and subcomponents from j0cFullMatch so added/reordered vendor props never break matching.
  const ctxMatch = j0cFullMatch.match(/\{[^}]*refreshModels:([A-Za-z0-9_$]+)[^}]*isModelListLoading:([A-Za-z0-9_$]+)[^}]*\}=([A-Za-z0-9_$]+)\(\)/);
  if (!ctxMatch) return null;
  const [, refreshVar, loadingVar, contextHook] = ctxMatch;

  const loadingMatch = j0cFullMatch.match(
    new RegExp(`if\\(${escapeRegExp(loadingVar)}\\)return ${escapedReactVar}\\.createElement\\(([A-Za-z0-9_$]+),\\{refreshModels:${escapeRegExp(refreshVar)}\\}\\)`),
  );
  const refreshMatch = j0cFullMatch.match(
    new RegExp(`"model-selector-empty"[\\s\\S]*?${escapedReactVar}\\.createElement\\(([A-Za-z0-9_$]+),\\{refreshModels:${escapeRegExp(refreshVar)}\\}\\)`),
  );
  const customMatch = j0cFullMatch.match(
    new RegExp(`${escapedReactVar}\\.createElement\\(([A-Za-z0-9_$]+),\\{customModels:[A-Za-z0-9_$]+,onAddCustomModel:[A-Za-z0-9_$]+,onEditCustomModel:[A-Za-z0-9_$]+\\}\\)`),
  );
  if (!loadingMatch || !refreshMatch || !customMatch) return null;

  const loadingComp = loadingMatch[1];
  const refreshComp = refreshMatch[1];
  const customSectionComp = customMatch[1];

  const scrollHookMatch = j0cFullMatch.match(/\{scrollRef:[A-Za-z0-9_$]+,overflow:[A-Za-z0-9_$]+,onScroll:[A-Za-z0-9_$]+\}=([A-Za-z0-9_$]+)\(\)/);
  const scrollHook = scrollHookMatch?.[1] || '';
  const scrollCompMatch = scrollHook
    ? null
    : j0cFullMatch.match(new RegExp(`return ${escapedReactVar}\\.createElement\\(([A-Za-z0-9_$]+),null,[A-Za-z0-9_$]+\\)\\};?$`));
  const scrollContainerComp = scrollCompMatch?.[1] || '';

  // Match separator (DW/LQ/XK) inside j0c or k0c right after j0c
  const k0cSlice = source.slice(extractedFn.start, Math.min(source.length, extractedFn.start + j0cFullMatch.length + 1200));
  const sepMatch =
    j0cFullMatch.match(new RegExp(`${escapedReactVar}\\.createElement\\(([A-Za-z0-9_$]+),\\{className:"shrink-0 !mx-0"\\}\\)`)) ||
    k0cSlice.match(new RegExp(`&&${escapedReactVar}\\.createElement\\(([A-Za-z0-9_$]+),null\\)`));
  const separatorComp = sepMatch ? sepMatch[1] : '';

  // Dynamically extract the effort parser helper (e.g. bV=a=>{if(!a.isCustom)return Pkc.get(a.value)??Rkc(a.label)}
  // or older bW=a=>hSb.get(a.value)??jSb(a.label)) so renamed builds never inject a hardcoded undefined identifier.
  const effortParserDefMatch = source.match(
    /(?:^|[,;\n\r\s])(?:(?:var|let|const)\s+)?([A-Za-z0-9_$]+)=([A-Za-z0-9_$]+)=>(?:\{if\(!\2\.isCustom\)return\s+)?[A-Za-z0-9_$]+\.get\(\2\.value\)\?\?[A-Za-z0-9_$]+\(\2\.label\)\}?/,
  );
  const effortParserCallMatch = effortParserDefMatch
    ? null
    : source.match(
        /b=\(c=[A-Za-z0-9_$]+\(a,b\)\)\?([A-Za-z0-9_$]+)\(a\):void 0;return c&&b\?\{name:c\.base,effort:b\.effort\}:\{name:a\.label\}\};/,
      );
  const effortParserFn = effortParserDefMatch?.[1] ?? effortParserCallMatch?.[1] ?? null;

  return {
    reactVar,
    itemComp,
    menuItemComp,
    groupComp,
    subComp,
    subTriggerComp,
    subContentComp,
    separatorComp,
    j0cFullMatch,
    j0cVar,
    contextHook,
    scrollHook,
    scrollContainerComp,
    loadingComp,
    refreshComp,
    customSectionComp,
    effortParserFn,
  };
}

export function patchMainJsModelSelector(
  source: string,
  proxyPort: number,
  initialProviderMap: Record<string, CustomProviderLookupEntry>,
  uiToken = '',
): { code: string; patched: boolean; missed: string[] } {
  const ids = extractMainJsIdentifiers(source);
  if (!ids) {
    return { code: source, patched: false, missed: [] };
  }

  const {
    reactVar: R,
    itemComp: H,
    menuItemComp: ZW,
    groupComp: I,
    subComp: GW,
    subTriggerComp: HW,
    subContentComp: yW,
    separatorComp: DW,
    j0cFullMatch,
    j0cVar: J,
    contextHook: P6,
    scrollHook: TA,
    scrollContainerComp: DRD,
    loadingComp: G0,
    refreshComp: F0,
    customSectionComp: E0,
    effortParserFn,
  } = ids;

  const initJson = JSON.stringify(initialProviderMap);
  const providersUrl = `http://127.0.0.1:${proxyPort}/_ui/custom-providers.json${uiToken ? `?t=${encodeURIComponent(uiToken)}` : ''}`;
  const dividerExpr = DW ? `${R}.createElement(${DW},{key:"__agy_div__"})` : `${R}.createElement("div",{key:"__agy_div__",className:"my-1 h-px bg-border"})`;

  const scrollInitExpr = TA ? `,{scrollRef:l,overflow:m,onScroll:n}=${TA}()` : '';
  const scrollBodyExpr = TA
    ? `${R}.createElement("div",{ref:l,onScroll:n,className:"flex flex-col flex-grow min-h-0 pt-0 overflow-y-auto overscroll-y-none pb-1 gap-px scrollbar-none"},pEl),m.top&&${R}.createElement("div",{"aria-hidden":"true",className:"bg-gradient-to-b pointer-events-none absolute top-0 left-0 right-0 h-6 from-card to-transparent"}),m.bottom&&${R}.createElement("div",{"aria-hidden":"true",className:"bg-gradient-to-t pointer-events-none absolute bottom-0 left-0 right-0 h-6 from-card to-transparent"})`
    : DRD
      ? `${R}.createElement(${DRD},null,pEl)`
      : `${R}.createElement("div",{className:"flex flex-col flex-grow min-h-0 pt-0 overflow-y-auto overscroll-y-none pb-1 gap-px scrollbar-none"},pEl)`;

  const replacement = `var ${J}=()=>{if(typeof document!=="undefined"&&document.documentElement)document.documentElement.dataset.agyMitmSelector="1";var readSelCfg=()=>{var ds=typeof document!=="undefined"&&document.documentElement?document.documentElement.dataset:{};var cols=Number(ds.agySelectorCols);return{cols:(cols===2||cols===3)?cols:1,style:(ds.agySelectorStyle==="pill"||ds.agySelectorStyle==="divider")?ds.agySelectorStyle:"clean",cellFill:ds.agySelectorCellFill==="panel"?"panel":"tinted",density:ds.agySelectorDensity==="compact"?"compact":"normal",longNames:(ds.agySelectorLongNames==="span"||ds.agySelectorLongNames==="truncate")?ds.agySelectorLongNames:"autofit"};};var {groups:a,refreshModels:b,customModels:c,onAddCustomModel:d,onEditCustomModel:f,showCustomModelHeader:g,bestOfNConfig:h,isModelListLoading:k,selectedModel:sm,setSelectedModel:ssm}=${P6}()${scrollInitExpr},[sq,setSq]=${R}.useState(""),[pm,setPm]=${R}.useState(()=>(window.__AGY_PROVIDERS_INIT__||(window.__AGY_PROVIDERS_INIT__=${initJson}))),[selCfg,setSelCfg]=${R}.useState(readSelCfg),[cfgOpen,setCfgOpen]=${R}.useState(!1),gridRef=typeof ${R}.useRef==="function"?${R}.useRef(null):{current:null};var updateSelCfg=patch=>{var next={...selCfg,...patch};setSelCfg(next);if(typeof document!=="undefined"&&document.documentElement){var ds=document.documentElement.dataset;ds.agySelectorCols=String(next.cols);ds.agySelectorStyle=next.style;ds.agySelectorCellFill=next.cellFill;ds.agySelectorDensity=next.density;ds.agySelectorLongNames=next.longNames;ds.agySelectorDirty=String(Date.now());}};var syncProviders=force=>{var mv=typeof document!=="undefined"&&document.documentElement?document.documentElement.dataset.agyModelsVersion||"":"";var verChanged=!!mv&&mv!==(window.__AGY_LAST_MODELS_VER__||"");if(verChanged)window.__AGY_LAST_MODELS_VER__=mv;var labels=new Set();for(var grp of a){for(var opt of grp.options)labels.add(norm(opt.label));}var loaded=labels.size>0;var refetch=()=>{if(typeof b!=="function")return;window.__AGY_LAST_REFETCH__=Date.now();b();};fetch("${providersUrl}").then(r=>r.ok?r.json():null).then(j=>{if(j&&typeof j==="object"){var jStr=JSON.stringify(j);var changed=JSON.stringify(window.__AGY_PROVIDERS_INIT__||{})!==jStr;var providersInMap=new Set();for(var kv of Object.values(j)){if(kv&&kv.providerName)providersInMap.add(kv.providerName);}var matchedProviders=new Set();for(var lbl of labels){var hit=j[lbl];if(hit&&hit.providerName)matchedProviders.add(hit.providerName);}var missingNow=loaded&&[...providersInMap].some(p=>!matchedProviders.has(p));var missing=missingNow&&window.__AGY_LAST_MISSING_SIG__!==jStr;if(missing)window.__AGY_LAST_MISSING_SIG__=jStr;else if(!missingNow)window.__AGY_LAST_MISSING_SIG__="";window.__AGY_PROVIDERS_INIT__=j;window.__AGY_PROVIDERS_KEYS__=Object.keys(j).sort();if(changed)setPm(j);if(changed||verChanged||missing||force){refetch();if(missing)setTimeout(()=>{if(!stoppedRef&&document.documentElement)refetch();},700);}}}).catch(()=>{if((verChanged||force)&&typeof b==="function")refetch();});};var stoppedRef=false;${R}.useEffect(()=>{if(typeof document!=="undefined"&&document.documentElement)document.documentElement.dataset.agyMitmSelector="1";setSelCfg(readSelCfg());var mo=typeof MutationObserver!=="undefined"&&document.documentElement?new MutationObserver(()=>setSelCfg(readSelCfg())):null;if(mo)mo.observe(document.documentElement,{attributes:!0,attributeFilter:["data-agy-selector-cols","data-agy-selector-style","data-agy-selector-cell-fill","data-agy-selector-density","data-agy-selector-long-names"]});syncProviders(!1);var iv=setInterval(()=>syncProviders(!1),2000);return()=>{stoppedRef=true;clearInterval(iv);if(mo)mo.disconnect();};},[]);var effRe=/\\s*\\((low|medium|high|xhigh|minimal|extra|max)\\)\\s*$/iu;var effOrder={minimal:0,low:1,medium:2,high:3,xhigh:4,extra:5,max:6};var effCap=e=>e.toLowerCase()==="xhigh"?"XHigh":e.charAt(0).toUpperCase()+e.slice(1).toLowerCase();var norm=s=>String(s||"").replace(/^[\\u2B50\\s]+/u,"").replace(/^[\\u{1F7E2}\\u{1F534}\\u26AA\\u{1F7E1}\\u2B50\\s•·|-]+(?:\\[[^\\]]+\\]\\s*)?[•·|-]?\\s*/u,"").replace(effRe,"").replace(/\\s+/g," ").trim().toLowerCase();var renderProviderItems=opts=>{var byBase=new Map();for(var opt of opts){var raw=String(opt.label||"");var em=raw.match(effRe);var base=em?raw.slice(0,em.index).trim():raw;var arr=byBase.get(base)||[];arr.push({opt:opt,eff:em?effCap(em[1]):null,ord:em?(effOrder[em[1].toLowerCase()]??9):9});byBase.set(base,arr);}var out=[];for(let [base,vars] of byBase.entries()){if(vars.length>=2&&vars.every(v=>v.eff)){vars.sort((x,y)=>x.ord-y.ord);let selV=sm?vars.find(v=>v.opt.label===sm.label):null;let defV=selV||vars.find(v=>v.eff==="Medium")||vars[0];out.push(${R}.createElement(${GW},{key:"eg_"+base,title:base},${R}.createElement(${HW},{selected:!!selV,disabled:!!defV.opt.disabled,onDesktopClick:()=>{ssm&&ssm({...defV.opt,isCustom:!0});}},${R}.createElement("span",{"data-testid":"model-selector-effort-group","data-model-base":base,className:"truncate text-sm text-left"},base),${R}.createElement("span",{className:"shrink-0 opacity-70 text-sm"},defV.eff)),${R}.createElement(${yW},{side:"right",align:"start",collisionBoundary:"viewport",className:"min-w-40"},${R}.createElement("div",{className:"flex flex-col gap-px"},vars.map(v=>${R}.createElement(${ZW},{key:"eff_"+v.opt.label,selected:!!(sm&&sm.label===v.opt.label),disabled:!!v.opt.disabled,onClick:()=>{ssm&&ssm({...v.opt,isCustom:!0});}},${R}.createElement("span",{"data-testid":"model-selector-effort-option",className:"truncate"},v.eff)))))));}else{for(let v of vars){out.push(${R}.createElement(${H},{key:"m_"+v.opt.label,model:{...v.opt,isCustom:!0}}));}}}return out;};var p=h?.isBestOfNEnabled??!1;if(k)return ${R}.createElement(${G0},{refreshModels:b});var q=a.some(t=>t.options.length>0);var ql=sq.trim().toLowerCase();var off=[];var pmap=new Map();for(var grp of a){for(var opt of grp.options){var lbl=norm(opt.label);var hit=pm[lbl];if(hit&&hit.providerName){var arr=pmap.get(hit.providerName)||[];arr.push(opt);pmap.set(hit.providerName,arr);}else{off.push({groupName:grp.groupName,opt:opt});}}}var bodyNodes=[];if(ql){var allMatches=[];for(var item of off){if(String(item.opt.label||"").toLowerCase().includes(ql))allMatches.push(item.opt);}for(var [pn,opts] of pmap.entries()){for(var opt of opts){if((String(opt.label||"")+" "+pn).toLowerCase().includes(ql))allMatches.push(opt);}}bodyNodes=allMatches.length?allMatches.map(opt=>${R}.createElement(${H},{key:"s_"+opt.label,model:{...opt,isCustom:!0}})):[${R}.createElement("div",{key:"__agy_empty__",className:"text-xs opacity-60 px-2 py-3 text-center"},"No matching models")];}else if(q){var offByGrp=new Map();for(var item of off){var arr=offByGrp.get(item.groupName)||[];arr.push(item.opt);offByGrp.set(item.groupName,arr);}for(var [gn,opts] of offByGrp.entries()){if(opts.length)bodyNodes.push(${R}.createElement(${I},{key:"off_"+gn,group:{groupName:gn,options:opts}}));}if(pmap.size>0){bodyNodes.push(${dividerExpr});if(selCfg.cols>1){var gridNodes=[];var cursor=0;var gridW=gridRef.current?gridRef.current.getBoundingClientRect().width:280;var spanLimit=selCfg.cols===3?10:15;for(var [pn,opts] of pmap.entries()){var act=sm&&opts.some(o=>o.label===sm.label||norm(o.label)===norm(sm.label));var isFullRow=selCfg.longNames==="span"&&pn.length>spanLimit;if(isFullRow&&cursor%selCfg.cols!==0)cursor+=selCfg.cols-(cursor%selCfg.cols);var colIdx=isFullRow?0:(cursor%selCfg.cols);cursor+=isFullRow?selCfg.cols:1;var remCols=isFullRow?0:(selCfg.cols-1-colIdx);var sideOff=remCols>0?Math.round(gridW*(remCols/selCfg.cols))+6:6;var fSize=selCfg.longNames==="autofit"&&!isFullRow?(selCfg.cols===3?(pn.length>10?"10px":pn.length>7?"11px":"12px"):(pn.length>15?"10.5px":pn.length>12?"11.5px":(selCfg.density==="compact"?"12px":"13px"))):(selCfg.density==="compact"?"12px":"13px");var cellStyle={minWidth:0};if(isFullRow)cellStyle.gridColumn="1 / -1";if(selCfg.style==="pill"){cellStyle.border="1px solid var(--border, rgba(128,128,128,0.22))";cellStyle.borderRadius="6px";cellStyle.background=selCfg.cellFill==="panel"?"var(--popover, var(--card, transparent))":"color-mix(in srgb, currentColor 3%, transparent)";cellStyle.overflow="hidden";}else if(selCfg.style==="divider"&&colIdx>0){cellStyle.borderLeft="1px solid var(--border, rgba(128,128,128,0.22))";cellStyle.paddingLeft="3px";}var trigCls=selCfg.density==="compact"?"py-1 px-1.5 min-w-0":"px-1.5 min-w-0";gridNodes.push(${R}.createElement("div",{key:"prov_cell_"+pn,title:pn,style:cellStyle,className:"min-w-0"},${R}.createElement(${GW},{key:"prov_"+pn,title:pn},${R}.createElement(${HW},{selected:!!act,disabled:!1,className:trigCls},${R}.createElement("span",{className:"truncate text-left flex-1 min-w-0",style:{fontSize:fSize,lineHeight:selCfg.density==="compact"?"1.25":"1.35"}},pn)),${R}.createElement(${yW},{side:"right",align:"start",sideOffset:sideOff,collisionBoundary:"viewport",className:"min-w-56"},${R}.createElement("div",{className:"flex flex-col gap-px max-h-80 overflow-y-auto"},renderProviderItems(opts))))));}bodyNodes.push(${R}.createElement("div",{key:"__agy_pgrid__",ref:gridRef,"data-agy-provider-grid":String(selCfg.cols),"data-agy-provider-style":selCfg.style,style:{display:"grid",gridTemplateColumns:"repeat("+selCfg.cols+",minmax(0,1fr))",gap:selCfg.style==="pill"?"3px":"2px 4px",padding:"0 2px"}},gridNodes));}else{for(var [pn,opts] of pmap.entries()){var act=sm&&opts.some(o=>o.label===sm.label||norm(o.label)===norm(sm.label));bodyNodes.push(${R}.createElement(${GW},{key:"prov_"+pn,title:pn},${R}.createElement(${HW},{selected:!!act,disabled:!1,className:selCfg.density==="compact"?"py-1":""},${R}.createElement("span",{className:selCfg.density==="compact"?"truncate text-xs text-left flex-1":"truncate text-sm text-left flex-1"},pn)),${R}.createElement(${yW},{side:"right",align:"start",collisionBoundary:"viewport",className:"min-w-56"},${R}.createElement("div",{className:"flex flex-col gap-px max-h-80 overflow-y-auto"},renderProviderItems(opts)))));}}}}else{bodyNodes=[${R}.createElement("div",{key:"__empty__","data-testid":"model-selector-empty",className:"flex flex-col items-center gap-3 px-2 py-4"},${R}.createElement("span",{className:"text-sm opacity-50"},"No models available"),${R}.createElement(${F0},{refreshModels:b}))];}var pillRow=(label,items,cur,onPick,dim)=>${R}.createElement("div",{style:{display:"flex",alignItems:"center",justifyContent:"space-between",gap:"6px",opacity:dim?0.45:1}},${R}.createElement("span",{className:"text-[11px] text-muted-foreground shrink-0"},label),${R}.createElement("div",{style:{display:"flex",alignItems:"center",gap:"3px"}},items.map(([val,txt])=>${R}.createElement("button",{key:String(val),type:"button",onClick:e=>{e.stopPropagation();onPick(val);},style:{fontSize:"10.5px",lineHeight:"1",padding:"4px 7px",borderRadius:"5px",border:"1px solid "+(cur===val?"var(--ring, rgba(148,163,184,0.55))":"var(--border, rgba(128,128,128,0.22))"),background:cur===val?"var(--accent, rgba(148,163,184,0.18))":"transparent",color:cur===val?"var(--foreground, inherit)":"var(--muted-foreground, inherit)",fontWeight:cur===val?600:400,cursor:"pointer"}},txt))));var cfgPanel=cfgOpen?${R}.createElement("div",{"data-agy-selector-settings":"1",onClick:e=>e.stopPropagation(),onPointerDown:e=>e.stopPropagation(),style:{margin:"0 6px 6px",padding:"8px",borderRadius:"8px",border:"1px solid var(--border, rgba(128,128,128,0.25))",background:"color-mix(in srgb, currentColor 3%, var(--popover, var(--card, transparent)))",display:"flex",flexDirection:"column",gap:"6px"}},pillRow("Columns",[[1,"1 Col"],[2,"2 Col"],[3,"3 Col"]],selCfg.cols,v=>updateSelCfg({cols:v}),!1),selCfg.cols>1&&pillRow("Grid Style",[["clean","Minimal"],["pill","Cards"],["divider","Divided"]],selCfg.style,v=>updateSelCfg({style:v}),!1),selCfg.cols>1&&selCfg.style==="pill"&&pillRow("Card Surface",[["tinted","Tinted"],["panel","Seamless"]],selCfg.cellFill,v=>updateSelCfg({cellFill:v}),!1),pillRow("Density",[["normal","Standard"],["compact","Compact"]],selCfg.density,v=>updateSelCfg({density:v}),!1),selCfg.cols>1&&pillRow("Long Labels",[["autofit","Auto-Scale"],["span","Full Width"],["truncate","Ellipsis"]],selCfg.longNames,v=>updateSelCfg({longNames:v}),!1),${R}.createElement("div",{style:{display:"flex",alignItems:"center",justifyContent:"space-between",paddingTop:"5px",marginTop:"1px",borderTop:"1px solid var(--border, rgba(128,128,128,0.18))"}},${R}.createElement("button",{type:"button",onClick:e=>{e.stopPropagation();syncProviders(!0);},className:"text-[11px] text-muted-foreground hover:text-foreground",style:{cursor:"pointer",padding:"2px 4px",borderRadius:"4px"}},"↻ Refresh models"),${R}.createElement("button",{type:"button",onClick:e=>{e.stopPropagation();setCfgOpen(!1);},className:"text-[11px] text-foreground font-medium",style:{cursor:"pointer",padding:"2px 6px",borderRadius:"4px",background:"var(--accent, rgba(148,163,184,0.16))"}},"Done"))):null;var pEl=${R}.createElement(${R}.Fragment,null,${R}.createElement("div",{"data-testid":"model-selector-header",className:"text-sm px-2 pb-1 text-muted-foreground font-medium flex items-center justify-between"},${R}.createElement("span",null,p?"Best of N Models":"Model"),${R}.createElement("button",{type:"button",title:"Layout settings","aria-label":"Layout settings","aria-expanded":cfgOpen,className:"rounded p-1 transition-colors "+(cfgOpen?"text-foreground bg-accent":"text-muted-foreground hover:text-foreground"),onPointerDown:e=>e.stopPropagation(),onClick:e=>{e.stopPropagation();setCfgOpen(v=>!v);}},${R}.createElement("svg",{viewBox:"0 0 16 16",fill:"none","aria-hidden":"true",className:"h-3.5 w-3.5"},${R}.createElement("path",{d:"M2.5 4.5h3m3 0h5M2.5 11.5h6m3 0h2M6.5 4.5a1.25 1.25 0 1 1 2.5 0 1.25 1.25 0 0 1-2.5 0Zm2 7a1.25 1.25 0 1 1 2.5 0 1.25 1.25 0 0 1-2.5 0Z",stroke:"currentColor",strokeWidth:"1.35",strokeLinecap:"round"})))),cfgPanel,${R}.createElement("div",{className:"px-1.5 pb-1.5"},${R}.createElement("div",{className:"relative flex items-center"},${R}.createElement("svg",{viewBox:"0 0 16 16",fill:"none","aria-hidden":"true",className:"pointer-events-none absolute left-3 h-3.5 w-3.5 text-muted-foreground"},${R}.createElement("path",{d:"M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10ZM14 14l-3.2-3.2",stroke:"currentColor",strokeWidth:"1.5",strokeLinecap:"round"})),${R}.createElement("input",{type:"search",value:sq,placeholder:"Search models...",autoFocus:!0,"aria-label":"Search models",className:"w-full rounded-md border border-border bg-background/60 py-1.5 pl-8 pr-6 text-xs outline-none focus:border-ring",onChange:e=>setSq(e.target.value),onKeyDown:e=>{if(e.key==="Escape"&&sq){e.preventDefault();e.stopPropagation();setSq("");}else if(e.key!=="Escape"&&e.key!=="Tab"){e.stopPropagation();}}}),sq&&${R}.createElement("button",{type:"button","aria-label":"Clear search",className:"absolute right-1.5 rounded px-1 text-xs text-muted-foreground hover:text-foreground",onClick:e=>{e.stopPropagation();setSq("");}},"✕"))),bodyNodes,g&&${R}.createElement(${E0},{customModels:c,onAddCustomModel:d,onEditCustomModel:f}));return ${R}.createElement("div",{className:"relative flex flex-col flex-grow min-h-0",ref:el=>{if(!el||!el.dataset)return;try{var uuidRe=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;var fk=Object.keys(el).find(k=>k.startsWith("__reactFiber")||k.startsWith("__reactInternalInstance"));var fiber=fk?el[fk]:null;for(var d=0;fiber&&d<80;d++,fiber=fiber.return){var pr=fiber.memoizedProps;if(!pr||typeof pr!=="object")continue;for(var v of [pr.conversationId,pr.cascadeId,pr.activeConversationId,pr.currentConversationId,pr.conversation&&pr.conversation.id,pr.cascade&&pr.cascade.id]){if(typeof v==="string"&&uuidRe.test(v)){el.dataset.agyConversationId=v;if(document.querySelectorAll("[data-agy-conversation-id]").length<=1)document.documentElement.dataset.agyConversationId=v;return;}}}}catch(_){}}},${scrollBodyExpr})};`;

  // Use function replacer so special `$&`, `$'`, `` $` ``, `$$` sequences inside
  // user-supplied model/provider names never expand and corrupt `/main.js`.
  let code = source.replace(j0cFullMatch, () => replacement);
  // Ensure h0c's nested effort submenu also uses collisionBoundary:"viewport" so it opens to the right of the provider submenu instead of flipping left into the main menu
  const effortSubRe = new RegExp(
    `${escapeRegExp(R)}\\.createElement\\(${escapeRegExp(yW)},\\{side:"right",\\s*align:"start",className:"min-w-40(?:\\s+max-w-60)?"\\}`,
  );
  const effortSubReplacement = `${R}.createElement(${yW},{side:"right",align:"start",collisionBoundary:"viewport",className:"min-w-40 max-w-60"}`;
  if (effortSubRe.test(code)) {
    code = code.replace(effortSubRe, () => effortSubReplacement);
  }
  // Remove `if(!a.isCustom)` guard inside the effort parser helper (e.g. bV) so custom models display dimmed effort labels in the trigger button
  if (effortParserFn) {
    const customGuardRe = new RegExp(
      `(${escapeRegExp(effortParserFn)}=([A-Za-z0-9_$]+)=>\\{)if\\(!\\2\\.isCustom\\)(return\\s+[A-Za-z0-9_$]+\\.get\\(\\2\\.value\\)\\?\\?[A-Za-z0-9_$]+\\(\\2\\.label\\)\\})`,
    );
    if (customGuardRe.test(code)) {
      code = code.replace(customGuardRe, '$1$3');
    }
  }
  /**
   * Effort tables the native picker holds only for its own models. Without them the effort of a
   * custom model stays inside the model name ("Model (High)") instead of rendering as the dimmed
   * effort suffix official models use. A renamed build is reported instead of silently unpatched.
   */
  const effortPatches: [name: string, find: string | RegExp | Array<string | RegExp>, replace: string | ((...args: string[]) => string) | Array<string | ((...args: string[]) => string)>][] = [
    [
      'effort order',
      ['["low","medium","high","xhigh","max"]', /"((?:[a-z]+ )*)low medium high xhigh max"\.split\(" "\)/g],
      ['["minimal","low","medium","high","xhigh","extra","max"]', '"$1minimal low medium high xhigh extra max".split(" ")'],
    ],
    [
      'effort labels',
      ['={low:"Low",', 'case "low":return"Low";'],
      ['={minimal:"Minimal",extra:"Extra",low:"Low",', 'case "minimal":return"Minimal";case "extra":return"Extra";case "low":return"Low";'],
    ],
    [
      'label effort pattern',
      [/=\/\^\(\.\*\?\)\\s\*\\\(\(((?:[a-z\\s+]+\|)*low\|medium\|high\|xhigh(?:\|extra\\s\+high)?\|max)\)\(\?:\\s\+thinking\)\?\\\)\\s\*\$\/i/g],
      [(_full: string, inner: string) => `=/^(.*?)\\s*\\((minimal|${inner.replace(/\|max$/, '|extra|max')})(?:\\s+thinking)?\\)\\s*$/i`],
    ],
    [
      'modelId effort pattern',
      [/=\/-\(((?:[a-z]+\|)*low\|medium\|high\|xhigh\|max)\)\$\//g],
      [(_full: string, inner: string) => `=/-(minimal|${inner.replace(/\|max$/, '|extra|max')})$/`],
    ],
  ];
  const geminiFilter = 'a?a.toLowerCase().includes("gemini"):!1';
  if (code.includes(geminiFilter)) {
    code = code.replace(geminiFilter, '!0');
  }
  const missed: string[] = [];
  if (effortParserFn) {
    effortPatches.push(
      [
        'effort fallback',
        'byEffort.size>=2?{name:c.displayName,effort:b.effort}:{name:a.label};',
        `byEffort.size>=2?{name:c.displayName,effort:b.effort}:(b=${effortParserFn}(a))?{name:b.base,effort:b.effort}:{name:a.label};`,
      ],
      [
        'effort fallback (ungrouped)',
        'return c&&b?{name:c.base,effort:b.effort}:{name:a.label}};',
        `return c&&b?{name:c.base,effort:b.effort}:(b=${effortParserFn}(a))?{name:b.base,effort:b.effort}:{name:a.label}};`,
      ],
    );
  }
  for (const [name, findSpec, replaceSpec] of effortPatches) {
    const finds = Array.isArray(findSpec) ? findSpec : [findSpec];
    const replaces = Array.isArray(replaceSpec) ? replaceSpec : [replaceSpec];
    let matched = false;
    for (let i = 0; i < finds.length; i++) {
      const f = finds[i];
      const r = replaces[i];
      if (typeof f === 'string') {
        if (code.includes(f)) {
          code = code.split(f).join(String(r));
          matched = true;
          break;
        }
      } else {
        f.lastIndex = 0;
        if (f.test(code)) {
          f.lastIndex = 0;
          code = typeof r === 'function' ? code.replace(f, r) : code.replace(f, r);
          matched = true;
          break;
        }
      }
    }
    if (!matched) missed.push(name);
  }
  if (!effortParserFn) {
    missed.push('effort fallback', 'effort fallback (ungrouped)');
  }
  return { code, patched: code !== source, missed };
}
