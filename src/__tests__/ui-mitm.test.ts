import { describe, expect, it } from 'vitest';
import { buildCustomProviderMap, inferCustomProviderName, patchMainJsModelSelector } from '../proxy/uiMitm';
import type { CustomModel } from '../proxy';

describe('UI MITM Model Selector Patcher', () => {
  it('builds normalized provider map with explicit providerName and suffix fallback', () => {
    const models = [
      {
        name: 'models/nim-1',
        displayName: '🟢 • nvidia/nemotron-3-ultra',
        provider: 'openai',
        providerName: 'NVIDIA NIM',
        apiUrl: 'https://integrate.api.nvidia.com/v1',
        apiKey: 'x',
        externalModelName: 'nvidia/nemotron-3-ultra',
        enabled: true,
      },
      {
        name: 'models/agnes-low',
        displayName: 'Agnes 2 5 Flash (Agnes AI) (low)',
        provider: 'openai',
        apiUrl: 'https://agnes.example/v1',
        apiKey: 'x',
        externalModelName: 'agnes-2.5-flash',
        enabled: true,
      },
      {
        name: 'models/disabled',
        displayName: 'Hidden Model',
        provider: 'openai',
        providerName: 'DisabledGroup',
        apiUrl: 'https://disabled.example/v1',
        apiKey: 'x',
        externalModelName: 'hidden',
        enabled: false,
      },
    ] as CustomModel[];

    const map = buildCustomProviderMap(models);
    expect(map['nvidia/nemotron-3-ultra']).toEqual({ providerName: 'NVIDIA NIM' });
    expect(map['agnes 2 5 flash (agnes ai)']).toEqual({ providerName: 'Agnes AI' });
    expect(map['hidden model']).toBeUndefined();
  });

  it('patches Antigravity /main.js model selector component with valid JavaScript syntax', () => {
    const sampleMainJs = `
      var h0c=({model:a})=>{return D.createElement(GW,{title:y.base},D.createElement(HW,{selected:A,disabled:v,onDesktopClick:()=>{}},D.createElement("span",{"data-testid":"model-selector-effort-group","data-model-base":y.base},y.base)),D.createElement(yW,{side:"right",align:"start",className:"min-w-40"},null));return D.createElement(zW,{"data-testid":"model-selector-item","data-model-label":a.label,selected:t,disabled:v,onClick:()=>{}},null);};
      var i0c=({group:a})=>D.createElement("div",{className:"flex flex-col gap-px"},a.options.map(b=>D.createElement(h0c,{key:b.label,model:b})));
      var j0c=()=>{var {groups:a,refreshModels:b,customModels:c,onAddCustomModel:d,onEditCustomModel:f,showCustomModelHeader:g,bestOfNConfig:h,isModelListLoading:k}=p6(),{scrollRef:l,overflow:m,onScroll:n}=tA(),p=h?.isBestOfNEnabled??!1;if(k)return D.createElement(g0c,{refreshModels:b});var q=a.some(t=>t.options.length>0);p=D.createElement(D.Fragment,null,D.createElement("div",{"data-testid":"model-selector-header",className:"text-sm px-2 pb-1 text-muted-foreground font-medium"},p?"Best of N Models":"Model"),q?a.map(t=>t.options.length>0&&D.createElement(i0c,{key:t.groupName,group:t})):D.createElement("div",{"data-testid":"model-selector-empty",className:"flex flex-col items-center gap-3 px-2 py-4"},D.createElement("span",{className:"text-sm opacity-50"},"No models available"),D.createElement(f0c,{refreshModels:b})),g&&D.createElement(e0c,{customModels:c,onAddCustomModel:d,onEditCustomModel:f}));return D.createElement("div",{className:"relative flex flex-col flex-grow min-h-0"},D.createElement("div",{ref:l,onScroll:n,className:"flex flex-col flex-grow min-h-0 pt-0 overflow-y-auto overscroll-y-none pb-1 gap-px scrollbar-none"},p),m.top&&D.createElement("div",{"aria-hidden":"true",className:"bg-gradient-to-b pointer-events-none absolute top-0 left-0 right-0 h-6 from-card to-transparent"}),m.bottom&&D.createElement("div",{"aria-hidden":"true",className:"bg-gradient-to-t pointer-events-none absolute bottom-0 left-0 right-0 h-6 from-card to-transparent"}))};
      var k0c=({extra:a}={})=>{return D.createElement(D.Fragment,null,(d||a)&&D.createElement(DW,null));};
      const gSb=["low","medium","high","xhigh","max"],aW={low:"Low",medium:"Medium",high:"High",xhigh:"Extra",max:"Max"},hSb=new Map,iSb=/^(.*?)\\s*\\((low|medium|high|xhigh|max)(?:\\s+thinking)?\\)\\s*$/i;
      var jSb=a=>{if(a=iSb.exec(a))return{base:a[1].trim(),effort:a[2].toLowerCase()}},bW=a=>hSb.get(a.value)??jSb(a.label);
      const lW=/-(low|medium|high|xhigh|max)$/;
      var nSb=(a,b)=>{var c=cW.get(b);if(c)return c=(b=fW(c,a))?c.groupsByKey.get(b.groupKey):void 0,b&&c&&c.byEffort.size>=2?{name:c.displayName,effort:b.effort}:{name:a.label};b=(c=hW(a,b))?bW(a):void 0;return c&&b?{name:c.base,effort:b.effort}:{name:a.label}};
    `;

    const result = patchMainJsModelSelector(sampleMainJs, 50999, {
      'nvidia/nemotron-3-ultra': { providerName: 'NVIDIA NIM' },
    });

    expect(result.patched).toBe(true);
    expect(result.code).toContain('document.documentElement.dataset.agyMitmSelector="1"');
    expect(result.code).toContain('data-agy-conversation-id');
    expect(result.code).toContain('__reactFiber');
    expect(result.code).toContain('http://127.0.0.1:50999/_ui/custom-providers.json');
    expect(result.code).toContain('D.createElement(GW,{key:"prov_"+pn,title:pn}');
    expect(result.code).toContain('D.createElement(DW,{key:"__agy_div__"})');
    // A custom model's effort must reach the trigger as its own dimmed suffix, not as part of the name.
    expect(result.missed).toEqual([]);
    expect(result.code).toContain('iSb=/^(.*?)\\s*\\((minimal|low|medium|high|xhigh|extra|max)(?:\\s+thinking)?\\)\\s*$/i');
    expect(result.code).toContain('aW={minimal:"Minimal",extra:"Extra",low:"Low",');
    expect(result.code).toContain('["minimal","low","medium","high","xhigh","extra","max"]');
    expect(result.code).toContain('lW=/-(minimal|low|medium|high|xhigh|extra|max)$/');
    expect(result.code).toContain('byEffort.size>=2?{name:c.displayName,effort:b.effort}:(b=bW(a))?{name:b.base,effort:b.effort}:{name:a.label};');
    expect(result.code).toContain('return c&&b?{name:c.base,effort:b.effort}:(b=bW(a))?{name:b.base,effort:b.effort}:{name:a.label}};');
    // Verify generated JS parses without SyntaxError
    expect(() => new Function(result.code)).not.toThrow();
  });

  it('reports effort tables it could not patch instead of silently leaving them', () => {
    const sampleMainJs = `
      var h0c=({model:a})=>{return D.createElement(GW,{title:y.base},D.createElement(HW,{selected:A,disabled:v,onDesktopClick:()=>{}},D.createElement("span",{"data-testid":"model-selector-effort-group","data-model-base":y.base},y.base)),D.createElement(yW,{side:"right",align:"start",className:"min-w-40"},null));return D.createElement(zW,{"data-testid":"model-selector-item","data-model-label":a.label,selected:t,disabled:v,onClick:()=>{}},null);};
      var i0c=({group:a})=>D.createElement("div",{className:"flex flex-col gap-px"},a.options.map(b=>D.createElement(h0c,{key:b.label,model:b})));
      var j0c=()=>{var {groups:a,refreshModels:b,customModels:c,onAddCustomModel:d,onEditCustomModel:f,showCustomModelHeader:g,bestOfNConfig:h,isModelListLoading:k}=p6(),{scrollRef:l,overflow:m,onScroll:n}=tA(),p=h?.isBestOfNEnabled??!1;if(k)return D.createElement(g0c,{refreshModels:b});var q=a.some(t=>t.options.length>0);p=D.createElement(D.Fragment,null,D.createElement("div",{"data-testid":"model-selector-header",className:"text-sm px-2 pb-1 text-muted-foreground font-medium"},p?"Best of N Models":"Model"),q?a.map(t=>t.options.length>0&&D.createElement(i0c,{key:t.groupName,group:t})):D.createElement("div",{"data-testid":"model-selector-empty",className:"flex flex-col items-center gap-3 px-2 py-4"},D.createElement("span",{className:"text-sm opacity-50"},"No models available"),D.createElement(f0c,{refreshModels:b})),g&&D.createElement(e0c,{customModels:c,onAddCustomModel:d,onEditCustomModel:f}));return D.createElement("div",{className:"relative flex flex-col flex-grow min-h-0"},D.createElement("div",{ref:l,onScroll:n,className:"flex flex-col flex-grow min-h-0 pt-0 overflow-y-auto overscroll-y-none pb-1 gap-px scrollbar-none"},p),m.top&&D.createElement("div",{"aria-hidden":"true",className:"bg-gradient-to-b pointer-events-none absolute top-0 left-0 right-0 h-6 from-card to-transparent"}),m.bottom&&D.createElement("div",{"aria-hidden":"true",className:"bg-gradient-to-t pointer-events-none absolute bottom-0 left-0 right-0 h-6 from-card to-transparent"}))};
      var k0c=({extra:a}={})=>{return D.createElement(D.Fragment,null,(d||a)&&D.createElement(DW,null));};
    `;
    const result = patchMainJsModelSelector(sampleMainJs, 50999, {});
    expect(result.patched).toBe(true);
    expect(result.missed).toEqual([
      'effort order',
      'effort labels',
      'label effort pattern',
      'modelId effort pattern',
      'effort fallback',
      'effort fallback (ungrouped)',
    ]);
  });

  it('gracefully falls back when /main.js does not match expected structure', () => {
    const result = patchMainJsModelSelector('console.log("unrecognized");', 50999, {});
    expect(result.patched).toBe(false);
    expect(result.code).toBe('console.log("unrecognized");');
  });

  it('binds per-model block scope in renderProviderItems so clicking one model never selects the last model', () => {
    const sampleMainJs = `
      var h0c=({model:a})=>{return D.createElement(GW,{title:y.base},D.createElement(HW,{selected:A,disabled:v,onDesktopClick:()=>{}},D.createElement("span",{"data-testid":"model-selector-effort-group","data-model-base":y.base},y.base)),D.createElement(yW,{side:"right",align:"start",className:"min-w-40"},null));return D.createElement(zW,{"data-testid":"model-selector-item","data-model-label":a.label,selected:t,disabled:v,onClick:()=>{}},null);};
      var i0c=({group:a})=>D.createElement("div",{className:"flex flex-col gap-px"},a.options.map(b=>D.createElement(h0c,{key:b.label,model:b})));
      var j0c=()=>{var {groups:a,refreshModels:b,customModels:c,onAddCustomModel:d,onEditCustomModel:f,showCustomModelHeader:g,bestOfNConfig:h,isModelListLoading:k}=p6(),{scrollRef:l,overflow:m,onScroll:n}=tA(),p=h?.isBestOfNEnabled??!1;if(k)return D.createElement(g0c,{refreshModels:b});var q=a.some(t=>t.options.length>0);p=D.createElement(D.Fragment,null,D.createElement("div",{"data-testid":"model-selector-header",className:"text-sm px-2 pb-1 text-muted-foreground font-medium"},p?"Best of N Models":"Model"),q?a.map(t=>t.options.length>0&&D.createElement(i0c,{key:t.groupName,group:t})):D.createElement("div",{"data-testid":"model-selector-empty",className:"flex flex-col items-center gap-3 px-2 py-4"},D.createElement("span",{className:"text-sm opacity-50"},"No models available"),D.createElement(f0c,{refreshModels:b})),g&&D.createElement(e0c,{customModels:c,onAddCustomModel:d,onEditCustomModel:f}));return D.createElement("div",{className:"relative flex flex-col flex-grow min-h-0"},D.createElement("div",{ref:l,onScroll:n,className:"flex flex-col flex-grow min-h-0 pt-0 overflow-y-auto overscroll-y-none pb-1 gap-px scrollbar-none"},p),m.top&&D.createElement("div",{"aria-hidden":"true",className:"bg-gradient-to-b pointer-events-none absolute top-0 left-0 right-0 h-6 from-card to-transparent"}),m.bottom&&D.createElement("div",{"aria-hidden":"true",className:"bg-gradient-to-t pointer-events-none absolute bottom-0 left-0 right-0 h-6 from-card to-transparent"}))};
      var k0c=({extra:a}={})=>{return D.createElement(D.Fragment,null,(d||a)&&D.createElement(DW,null));};
    `;
    const result = patchMainJsModelSelector(sampleMainJs, 50999, {});
    expect(result.code).toContain('for(let [base,vars] of byBase.entries())');
    expect(result.code).toContain('let defV=selV||vars.find(v=>v.eff==="Medium")||vars[0];');
    expect(result.code).not.toContain('var defV=');
  });

  it('does not expand $&, $\', $`, or $$ in user model or provider names when patching /main.js', () => {
    const sampleMainJs = `
      var h0c=({model:a})=>{return D.createElement(GW,{title:y.base},D.createElement(HW,{selected:A,disabled:v,onDesktopClick:()=>{}},D.createElement("span",{"data-testid":"model-selector-effort-group","data-model-base":y.base},y.base)),D.createElement(yW,{side:"right",align:"start",className:"min-w-40"},null));return D.createElement(zW,{"data-testid":"model-selector-item","data-model-label":a.label,selected:t,disabled:v,onClick:()=>{}},null);};
      var i0c=({group:a})=>D.createElement("div",{className:"flex flex-col gap-px"},a.options.map(b=>D.createElement(h0c,{key:b.label,model:b})));
      var j0c=()=>{var {groups:a,refreshModels:b,customModels:c,onAddCustomModel:d,onEditCustomModel:f,showCustomModelHeader:g,bestOfNConfig:h,isModelListLoading:k}=p6(),{scrollRef:l,overflow:m,onScroll:n}=tA(),p=h?.isBestOfNEnabled??!1;if(k)return D.createElement(g0c,{refreshModels:b});var q=a.some(t=>t.options.length>0);p=D.createElement(D.Fragment,null,D.createElement("div",{"data-testid":"model-selector-header",className:"text-sm px-2 pb-1 text-muted-foreground font-medium"},p?"Best of N Models":"Model"),q?a.map(t=>t.options.length>0&&D.createElement(i0c,{key:t.groupName,group:t})):D.createElement("div",{"data-testid":"model-selector-empty",className:"flex flex-col items-center gap-3 px-2 py-4"},D.createElement("span",{className:"text-sm opacity-50"},"No models available"),D.createElement(f0c,{refreshModels:b})),g&&D.createElement(e0c,{customModels:c,onAddCustomModel:d,onEditCustomModel:f}));return D.createElement("div",{className:"relative flex flex-col flex-grow min-h-0"},D.createElement("div",{ref:l,onScroll:n,className:"flex flex-col flex-grow min-h-0 pt-0 overflow-y-auto overscroll-y-none pb-1 gap-px scrollbar-none"},p),m.top&&D.createElement("div",{"aria-hidden":"true",className:"bg-gradient-to-b pointer-events-none absolute top-0 left-0 right-0 h-6 from-card to-transparent"}),m.bottom&&D.createElement("div",{"aria-hidden":"true",className:"bg-gradient-to-t pointer-events-none absolute bottom-0 left-0 right-0 h-6 from-card to-transparent"}))};
      var k0c=({extra:a}={})=>{return D.createElement(D.Fragment,null,(d||a)&&D.createElement(DW,null));};
    `;
    const providerName = 'Price $& $\' $` $$ AI';
    const result = patchMainJsModelSelector(sampleMainJs, 50999, {
      'model $& $` $$': { providerName },
    });
    expect(result.patched).toBe(true);
    expect(result.code).toContain(JSON.stringify(providerName));
    expect(() => new Function(result.code)).not.toThrow();
  });

  it('dynamically extracts renamed effort parser helper and skips fallback patches when absent', () => {
    const base = `
      var h0c=({model:a})=>{return D.createElement(GW,{title:y.base},D.createElement(HW,{selected:A,disabled:v,onDesktopClick:()=>{}},D.createElement("span",{"data-testid":"model-selector-effort-group","data-model-base":y.base},y.base)),D.createElement(yW,{side:"right",align:"start",className:"min-w-40"},null));return D.createElement(zW,{"data-testid":"model-selector-item","data-model-label":a.label,selected:t,disabled:v,onClick:()=>{}},null);};
      var i0c=({group:a})=>D.createElement("div",{className:"flex flex-col gap-px"},a.options.map(b=>D.createElement(h0c,{key:b.label,model:b})));
      var j0c=()=>{var {groups:a,refreshModels:b,customModels:c,onAddCustomModel:d,onEditCustomModel:f,showCustomModelHeader:g,bestOfNConfig:h,isModelListLoading:k}=p6(),{scrollRef:l,overflow:m,onScroll:n}=tA(),p=h?.isBestOfNEnabled??!1;if(k)return D.createElement(g0c,{refreshModels:b});var q=a.some(t=>t.options.length>0);p=D.createElement(D.Fragment,null,D.createElement("div",{"data-testid":"model-selector-header",className:"text-sm px-2 pb-1 text-muted-foreground font-medium"},p?"Best of N Models":"Model"),q?a.map(t=>t.options.length>0&&D.createElement(i0c,{key:t.groupName,group:t})):D.createElement("div",{"data-testid":"model-selector-empty",className:"flex flex-col items-center gap-3 px-2 py-4"},D.createElement("span",{className:"text-sm opacity-50"},"No models available"),D.createElement(f0c,{refreshModels:b})),g&&D.createElement(e0c,{customModels:c,onAddCustomModel:d,onEditCustomModel:f}));return D.createElement("div",{className:"relative flex flex-col flex-grow min-h-0"},D.createElement("div",{ref:l,onScroll:n,className:"flex flex-col flex-grow min-h-0 pt-0 overflow-y-auto overscroll-y-none pb-1 gap-px scrollbar-none"},p),m.top&&D.createElement("div",{"aria-hidden":"true",className:"bg-gradient-to-b pointer-events-none absolute top-0 left-0 right-0 h-6 from-card to-transparent"}),m.bottom&&D.createElement("div",{"aria-hidden":"true",className:"bg-gradient-to-t pointer-events-none absolute bottom-0 left-0 right-0 h-6 from-card to-transparent"}))};
      var k0c=({extra:a}={})=>{return D.createElement(D.Fragment,null,(d||a)&&D.createElement(DW,null));};
      const gSb=["low","medium","high","xhigh","max"],aW={low:"Low",medium:"Medium",high:"High",xhigh:"Extra",max:"Max"},hSb=new Map,iSb=/^(.*?)\\s*\\((low|medium|high|xhigh|max)(?:\\s+thinking)?\\)\\s*$/i;
      const lW=/-(low|medium|high|xhigh|max)$/;
    `;
    const withRenamedParser =
      base +
      `var jSb=a=>{if(a=iSb.exec(a))return{base:a[1].trim(),effort:a[2].toLowerCase()}},parseEff=a=>hSb.get(a.value)??jSb(a.label);` +
      `var nSb=(a,b)=>{var c=cW.get(b);if(c)return c=(b=fW(c,a))?c.groupsByKey.get(b.groupKey):void 0,b&&c&&c.byEffort.size>=2?{name:c.displayName,effort:b.effort}:{name:a.label};b=(c=hW(a,b))?parseEff(a):void 0;return c&&b?{name:c.base,effort:b.effort}:{name:a.label}};`;
    const renamed = patchMainJsModelSelector(withRenamedParser, 50999, {});
    expect(renamed.missed).toEqual([]);
    expect(renamed.code).toContain('(b=parseEff(a))?{name:b.base,effort:b.effort}:{name:a.label};');
    expect(renamed.code).not.toContain('bW(a)');
    expect(() => new Function(renamed.code)).not.toThrow();

    const withoutParser =
      base +
      `var nSb=(a,b)=>{var c=cW.get(b);if(c)return c=(b=fW(c,a))?c.groupsByKey.get(b.groupKey):void 0,b&&c&&c.byEffort.size>=2?{name:c.displayName,effort:b.effort}:{name:a.label};b=c?unknown(a,b):void 0;return c&&b?{name:c.base,effort:b.effort}:{name:a.label}};`;
    const skipped = patchMainJsModelSelector(withoutParser, 50999, {});
    expect(skipped.missed).toEqual(['effort fallback', 'effort fallback (ungrouped)']);
    expect(skipped.code).not.toContain('bW(a)');
    expect(() => new Function(skipped.code)).not.toThrow();
  });

  it('escapes $ in minified React identifier and avoids redundant refreshModels on initial mount', async () => {
    const sampleMainJs = `
      var h0c=({model:a})=>{return $R.createElement(GW,{title:y.base},$R.createElement(HW,{selected:A,disabled:v,onDesktopClick:()=>{}},$R.createElement("span",{"data-testid":"model-selector-effort-group","data-model-base":y.base},y.base)),$R.createElement(yW,{side:"right",align:"start",className:"min-w-40"},null));return $R.createElement(zW,{"data-testid":"model-selector-item","data-model-label":a.label,selected:t,disabled:v,onClick:()=>{}},null);};
      var i0c=({group:a})=>$R.createElement("div",{className:"flex flex-col gap-px"},a.options.map(b=>$R.createElement(h0c,{key:b.label,model:b})));
      var j0c=()=>{var {groups:a,refreshModels:b,customModels:c,onAddCustomModel:d,onEditCustomModel:f,showCustomModelHeader:g,bestOfNConfig:h,isModelListLoading:k}=p6(),{scrollRef:l,overflow:m,onScroll:n}=tA(),p=h?.isBestOfNEnabled??!1;if(k)return $R.createElement(g0c,{refreshModels:b});var q=a.some(t=>t.options.length>0);p=$R.createElement($R.Fragment,null,$R.createElement("div",{"data-testid":"model-selector-header",className:"text-sm px-2 pb-1 text-muted-foreground font-medium"},p?"Best of N Models":"Model"),q?a.map(t=>t.options.length>0&&$R.createElement(i0c,{key:t.groupName,group:t})):$R.createElement("div",{"data-testid":"model-selector-empty",className:"flex flex-col items-center gap-3 px-2 py-4"},$R.createElement("span",{className:"text-sm opacity-50"},"No models available"),$R.createElement(f0c,{refreshModels:b})),g&&$R.createElement(e0c,{customModels:c,onAddCustomModel:d,onEditCustomModel:f}));return $R.createElement("div",{className:"relative flex flex-col flex-grow min-h-0"},$R.createElement("div",{ref:l,onScroll:n,className:"flex flex-col flex-grow min-h-0 pt-0 overflow-y-auto overscroll-y-none pb-1 gap-px scrollbar-none"},p),m.top&&$R.createElement("div",{"aria-hidden":"true",className:"bg-gradient-to-b pointer-events-none absolute top-0 left-0 right-0 h-6 from-card to-transparent"}),m.bottom&&$R.createElement("div",{"aria-hidden":"true",className:"bg-gradient-to-t pointer-events-none absolute bottom-0 left-0 right-0 h-6 from-card to-transparent"}))};
      var k0c=({extra:a}={})=>{return $R.createElement($R.Fragment,null,(d||a)&&$R.createElement(DW,null));};
    `;
    const initialMap = { 'my-model': { providerName: 'My Provider' } };
    const result = patchMainJsModelSelector(sampleMainJs, 50999, initialMap);
    expect(result.patched).toBe(true);
    expect(result.code).toContain('$R.createElement(GW,{key:"prov_"+pn,title:pn}');

    // Execute patched j0c with minimal React stubs and verify unchanged provider map does not trigger refreshModels()
    let refreshCount = 0;
    const effects: Array<() => void> = [];
    const fakeWindow: Record<string, unknown> = {};
    const fakeReact = {
      Fragment: Symbol('Fragment'),
      createElement: () => ({}),
      useState: (init: unknown) => [typeof init === 'function' ? (init as () => unknown)() : init, () => {}],
      useEffect: (fn: () => void) => effects.push(fn),
    };
    const fn = new Function(
      '$R',
      'p6',
      'tA',
      'GW',
      'HW',
      'yW',
      'zW',
      'DW',
      'g0c',
      'f0c',
      'e0c',
      'window',
      'document',
      'fetch',
      `${result.code}\nreturn j0c;`,
    );
    const j0c = fn(
      fakeReact,
      () => ({
        groups: [],
        refreshModels: () => {
          refreshCount++;
        },
        customModels: [],
        onAddCustomModel: () => {},
        onEditCustomModel: () => {},
        showCustomModelHeader: false,
        bestOfNConfig: null,
        isModelListLoading: false,
        selectedModel: null,
        setSelectedModel: () => {},
      }),
      () => ({ scrollRef: null, overflow: { top: false, bottom: false }, onScroll: () => {} }),
      'GW',
      'HW',
      'yW',
      'zW',
      'DW',
      'g0c',
      'f0c',
      'e0c',
      fakeWindow,
      { documentElement: { dataset: {} } },
      async () => ({ ok: true, json: async () => initialMap }),
    );
    j0c();
    expect(fakeWindow.__AGY_PROVIDERS_INIT__).toEqual(initialMap);
    for (const eff of effects) eff();
    await new Promise((r) => setTimeout(r, 0));
    expect(refreshCount).toBe(0);
  });

  it('recognizes (Max) as an effort suffix in provider map normalization and patched effort grouping', () => {
    const map = buildCustomProviderMap([
      {
        name: 'models/meta-muse-max',
        displayName: 'Meta Muse (Max)',
        provider: 'custom',
        providerName: 'Meta',
        apiUrl: 'https://api.example/v1',
        externalModelName: 'meta-muse',
      },
    ]);
    expect(map['meta muse']).toEqual({ providerName: 'Meta' });
    expect(inferCustomProviderName({ name: 'models/m', displayName: 'Meta Muse (Max)', provider: 'custom' })).toBe('custom');

    const sampleMainJs = `
      var h0c=({model:a})=>{return D.createElement(GW,{title:y.base},D.createElement(HW,{selected:A,disabled:v,onDesktopClick:()=>{}},D.createElement("span",{"data-testid":"model-selector-effort-group","data-model-base":y.base},y.base)),D.createElement(yW,{side:"right",align:"start",className:"min-w-40"},null));return D.createElement(zW,{"data-testid":"model-selector-item","data-model-label":a.label,selected:t,disabled:v,onClick:()=>{}},null);};
      var i0c=({group:a})=>D.createElement("div",{className:"flex flex-col gap-px"},a.options.map(b=>D.createElement(h0c,{key:b.label,model:b})));
      var j0c=()=>{var {groups:a,refreshModels:b,customModels:c,onAddCustomModel:d,onEditCustomModel:f,showCustomModelHeader:g,bestOfNConfig:h,isModelListLoading:k}=p6(),{scrollRef:l,overflow:m,onScroll:n}=tA(),p=h?.isBestOfNEnabled??!1;if(k)return D.createElement(g0c,{refreshModels:b});var q=a.some(t=>t.options.length>0);p=D.createElement(D.Fragment,null,D.createElement("div",{"data-testid":"model-selector-header",className:"text-sm px-2 pb-1 text-muted-foreground font-medium"},p?"Best of N Models":"Model"),q?a.map(t=>t.options.length>0&&D.createElement(i0c,{key:t.groupName,group:t})):D.createElement("div",{"data-testid":"model-selector-empty",className:"flex flex-col items-center gap-3 px-2 py-4"},D.createElement("span",{className:"text-sm opacity-50"},"No models available"),D.createElement(f0c,{refreshModels:b})),g&&D.createElement(e0c,{customModels:c,onAddCustomModel:d,onEditCustomModel:f}));return D.createElement("div",{className:"relative flex flex-col flex-grow min-h-0"},D.createElement("div",{ref:l,onScroll:n,className:"flex flex-col flex-grow min-h-0 pt-0 overflow-y-auto overscroll-y-none pb-1 gap-px scrollbar-none"},p),m.top&&D.createElement("div",{"aria-hidden":"true",className:"bg-gradient-to-b pointer-events-none absolute top-0 left-0 right-0 h-6 from-card to-transparent"}),m.bottom&&D.createElement("div",{"aria-hidden":"true",className:"bg-gradient-to-t pointer-events-none absolute bottom-0 left-0 right-0 h-6 from-card to-transparent"}))};
    `;
    const patched = patchMainJsModelSelector(sampleMainJs, 50999, map);
    expect(patched.patched).toBe(true);
    expect(patched.code).toContain('low|medium|high|xhigh|minimal|extra|max');
    expect(patched.code).toContain('max:6');
  });

  it('patches Antigravity 2.38.0 property-chained effortGroup, multiline side/align, and bV isCustom guard', () => {
    const sample238 = `
      const Nkc=["low","medium","high","xhigh","max"],Okc={low:"Low",medium:"Medium",high:"High",xhigh:"Extra",max:"Max"},Pkc=new Map,Qkc=/^(.*?)\\s*\\((low|medium|high|xhigh|max)(?:\\s+thinking)?\\)\\s*$/i;var Rkc=a=>{if(a=Qkc.exec(a))return{base:a[1].trim(),effort:a[2].toLowerCase()}},bV=a=>{if(!a.isCustom)return Pkc.get(a.value)??Rkc(a.label)};
      var Ykc=(a,b)=>{var c=cV.get(b);if(c)return c=(b=dV(c,a))?c.groupsByKey.get(b.groupKey):void 0,b&&c&&c.byEffort.size>=2?{name:c.displayName,effort:b.effort}:{name:a.label};b=(c=fV(a,b))?bV(a):void 0;return c&&b?{name:c.base,effort:b.effort}:{name:a.label}};
      var XCd=({model:a})=>{if(v.kind==="effortGroup"){return F.createElement(FO,{title:v.effortGroup.base},F.createElement(GO,{selected:v.baseActive,disabled:S,"data-testid":"model-selector-effort-group-row"},null),F.createElement(xO,{side:"right",\nalign:"start",className:"min-w-40"},null))}return F.createElement(yO,{"data-testid":"model-selector-item","data-model-label":U,selected:R,disabled:S,onClick:()=>{b(a)}},null)};
      var YCd=({group:a})=>F.createElement("div",{className:"flex flex-col gap-px"},a.options.map(b=>F.createElement(XCd,{key:b.label,model:b})));
      var bDd=({upgrade:a}={})=>{var {groups:b,refreshModels:c,customModels:d,onAddCustomModel:f,onEditCustomModel:g,showCustomModelHeader:h,bestOfNConfig:k,isModelListLoading:l}=rV(),{scrollRef:m,overflow:n,onScroll:p}=HJ(),q=k?.isBestOfNEnabled??!1,r=a!==void 0&&!q,{available:t,locked:v}=F.useMemo(()=>r?ZCd(b):{available:b,locked:[]},[r,b]);if(l)return F.createElement(UCd,{refreshModels:c});var w=b.some(x=>x.options.length>0);a=F.createElement(F.Fragment,null,F.createElement("div",{"data-testid":"model-selector-header",className:"text-sm px-2 pb-1 text-muted-foreground font-medium"},q?"Best of N Models":"Model"),w?t.map(x=>x.options.length>0&&F.createElement(YCd,{key:x.groupName,group:x})):F.createElement("div",{"data-testid":"model-selector-empty",className:"flex flex-col items-center gap-3 px-2 py-4"},F.createElement("span",{className:"text-sm opacity-50"},"No models available"),F.createElement(TCd,{refreshModels:c})),a&&v.length>0&&F.createElement(F.Fragment,null,t.some(x=>x.options.length>0)&&F.createElement(CO,{className:"shrink-0 !mx-0"}),F.createElement(aDd,{planLocked:v,upgrade:a})),h&&F.createElement(SCd,{customModels:d,onAddCustomModel:f,onEditCustomModel:g}));return F.createElement("div",{className:"relative flex flex-col flex-grow min-h-0"},F.createElement("div",{ref:m,onScroll:p,className:"flex flex-col flex-grow min-h-0 pt-0 overflow-y-auto overscroll-y-none pb-1 gap-px scrollbar-none"},a),n.top&&F.createElement("div",{"aria-hidden":"true",className:"bg-gradient-to-b pointer-events-none absolute top-0 left-0 right-0 h-6 from-card to-transparent"}),n.bottom&&F.createElement("div",{"aria-hidden":"true",className:"bg-gradient-to-t pointer-events-none absolute bottom-0 left-0 right-0 h-6 from-card to-transparent"}))};
    `;
    const out = patchMainJsModelSelector(sample238, 50999, { 'qwen 3 8 27b (qubax)': { providerName: 'Qubax' } });
    expect(out.patched).toBe(true);
    expect(out.code).toContain('agyMitmSelector="1"');
    expect(out.code).toContain('bV=a=>{return Pkc.get(a.value)??Rkc(a.label)}');
    expect(out.code).toContain('collisionBoundary:"viewport",className:"min-w-40"');
    expect(out.code).toContain('(b=bV(a))?{name:b.base,effort:b.effort}:{name:a.label}');
  });

  it('supports 2-col and 3-col compact provider grid with autofit/span long-name modes and flush submenu offsets', () => {
    const sample = `
      var XCd=({model:a})=>{if(v.kind==="effortGroup"){return F.createElement(FO,{title:v.effortGroup.base},F.createElement(GO,{selected:v.baseActive,disabled:S,"data-testid":"model-selector-effort-group-row"},null),F.createElement(xO,{side:"right",align:"start",className:"min-w-40"},null))}return F.createElement(yO,{"data-testid":"model-selector-item","data-model-label":U,selected:R,disabled:S,onClick:()=>{b(a)}},null)};
      var YCd=({group:a})=>F.createElement("div",{className:"flex flex-col gap-px"},a.options.map(b=>F.createElement(XCd,{key:b.label,model:b})));
      var bDd=({upgrade:a}={})=>{var {groups:b,refreshModels:c,customModels:d,onAddCustomModel:f,onEditCustomModel:g,showCustomModelHeader:h,bestOfNConfig:k,isModelListLoading:l}=rV(),{scrollRef:m,overflow:n,onScroll:p}=HJ(),q=k?.isBestOfNEnabled??!1,r=a!==void 0&&!q,{available:t,locked:v}=F.useMemo(()=>r?ZCd(b):{available:b,locked:[]},[r,b]);if(l)return F.createElement(UCd,{refreshModels:c});var w=b.some(x=>x.options.length>0);a=F.createElement(F.Fragment,null,F.createElement("div",{"data-testid":"model-selector-header",className:"text-sm px-2 pb-1 text-muted-foreground font-medium"},q?"Best of N Models":"Model"),w?t.map(x=>x.options.length>0&&F.createElement(YCd,{key:x.groupName,group:x})):F.createElement("div",{"data-testid":"model-selector-empty",className:"flex flex-col items-center gap-3 px-2 py-4"},F.createElement("span",{className:"text-sm opacity-50"},"No models available"),F.createElement(TCd,{refreshModels:c})),a&&v.length>0&&F.createElement(F.Fragment,null,t.some(x=>x.options.length>0)&&F.createElement(CO,{className:"shrink-0 !mx-0"}),F.createElement(aDd,{planLocked:v,upgrade:a})),h&&F.createElement(SCd,{customModels:d,onAddCustomModel:f,onEditCustomModel:g}));return F.createElement("div",{className:"relative flex flex-col flex-grow min-h-0"},F.createElement("div",{ref:m,onScroll:p,className:"flex flex-col flex-grow min-h-0 pt-0 overflow-y-auto overscroll-y-none pb-1 gap-px scrollbar-none"},a),n.top&&F.createElement("div",{"aria-hidden":"true",className:"bg-gradient-to-b pointer-events-none absolute top-0 left-0 right-0 h-6 from-card to-transparent"}),n.bottom&&F.createElement("div",{"aria-hidden":"true",className:"bg-gradient-to-t pointer-events-none absolute bottom-0 left-0 right-0 h-6 from-card to-transparent"}))};
    `;
    const out = patchMainJsModelSelector(sample, 50999, {
      'llama 3': { providerName: 'nvidia' },
      'claude 4': { providerName: 'Claude' },
      'long model': { providerName: 'Very Long Custom Provider Name' },
    });
    expect(out.patched).toBe(true);
    expect(out.code).toContain('agySelectorCols');
    expect(out.code).toContain('agySelectorCellFill');
    expect(out.code).toContain('agySelectorDirty');
    expect(out.code).toContain('data-agy-selector-settings');
    expect(out.code).toContain('Card Surface');
    expect(out.code).toContain('Seamless');
    expect(out.code).toContain('data-agy-provider-grid');
    expect(out.code).toContain('sideOffset:sideOff');
    expect(out.code).toContain('gridColumn="1 / -1"');
    expect(() => new Function(out.code)).not.toThrow();
  });

  it('does not repeatedly trigger refreshModels when custom-providers.json includes raw model.name alias keys', async () => {
    const sample = `
      var h0c=({model:a})=>{return D.createElement(GW,{title:y.base},D.createElement(HW,{selected:A,disabled:v,onDesktopClick:()=>{}},D.createElement("span",{"data-testid":"model-selector-effort-group","data-model-base":y.base},y.base)),D.createElement(yW,{side:"right",align:"start",className:"min-w-40"},null));return D.createElement(zW,{"data-testid":"model-selector-item","data-model-label":a.label,selected:t,disabled:v,onClick:()=>{}},null);};
      var i0c=({group:a})=>D.createElement("div",{className:"flex flex-col gap-px"},a.options.map(b=>D.createElement(h0c,{key:b.label,model:b})));
      var j0c=()=>{var {groups:a,refreshModels:b,customModels:c,onAddCustomModel:d,onEditCustomModel:f,showCustomModelHeader:g,bestOfNConfig:h,isModelListLoading:k}=p6(),{scrollRef:l,overflow:m,onScroll:n}=tA(),p=h?.isBestOfNEnabled??!1;if(k)return D.createElement(g0c,{refreshModels:b});var q=a.some(t=>t.options.length>0);p=D.createElement(D.Fragment,null,D.createElement("div",{"data-testid":"model-selector-header",className:"text-sm px-2 pb-1 text-muted-foreground font-medium"},p?"Best of N Models":"Model"),q?a.map(t=>t.options.length>0&&D.createElement(i0c,{key:t.groupName,group:t})):D.createElement("div",{"data-testid":"model-selector-empty",className:"flex flex-col items-center gap-3 px-2 py-4"},D.createElement("span",{className:"text-sm opacity-50"},"No models available"),D.createElement(f0c,{refreshModels:b})),g&&D.createElement(e0c,{customModels:c,onAddCustomModel:d,onEditCustomModel:f}));return D.createElement("div",{className:"relative flex flex-col flex-grow min-h-0"},D.createElement("div",{ref:l,onScroll:n,className:"flex flex-col flex-grow min-h-0 pt-0 overflow-y-auto overscroll-y-none pb-1 gap-px scrollbar-none"},p),m.top&&D.createElement("div",{"aria-hidden":"true",className:"bg-gradient-to-b pointer-events-none absolute top-0 left-0 right-0 h-6 from-card to-transparent"}),m.bottom&&D.createElement("div",{"aria-hidden":"true",className:"bg-gradient-to-t pointer-events-none absolute bottom-0 left-0 right-0 h-6 from-card to-transparent"}))};
      var k0c=({extra:a}={})=>{return D.createElement(D.Fragment,null,(d||a)&&D.createElement(DW,null));};
    `;
    const map = {
      'nemotron 3 ultra (nvidia nim)': { providerName: 'NVIDIA NIM' },
      'nvidia/nemotron-3-ultra': { providerName: 'NVIDIA NIM' },
    };
    const out = patchMainJsModelSelector(sample, 50999, map);
    expect(out.patched).toBe(true);

    let refreshCount = 0;
    const effectFns: Array<() => void> = [];
    const intervals: Array<() => void> = [];
    const D = {
      Fragment: Symbol('Fragment'),
      createElement: () => ({}),
      useState: (init: unknown) => [typeof init === 'function' ? (init as () => unknown)() : init, () => {}],
      useEffect: (fn: () => void) => {
        effectFns.push(fn);
      },
      useRef: (init: unknown) => ({ current: init }),
    };
    const p6 = () => ({
      groups: [{ groupName: 'Custom', options: [{ label: 'Nemotron 3 Ultra (NVIDIA NIM)' }] }],
      refreshModels: () => {
        refreshCount++;
      },
      customModels: [],
      onAddCustomModel: () => {},
      onEditCustomModel: () => {},
      showCustomModelHeader: false,
      bestOfNConfig: null,
      isModelListLoading: false,
      selectedModel: null,
      setSelectedModel: () => {},
    });
    const tA = () => ({ scrollRef: { current: null }, overflow: { top: false, bottom: false }, onScroll: () => {} });
    const fakeDoc = { documentElement: { dataset: {} as Record<string, string> } };
    const fakeWin: Record<string, unknown> = {};
    const fakeFetch = async () => ({ ok: true, json: async () => map });
    const fakeSetInterval = (fn: () => void) => {
      intervals.push(fn);
      return 1;
    };

    const runner = new Function(
      'D',
      'p6',
      'tA',
      'GW',
      'HW',
      'yW',
      'zW',
      'DW',
      'g0c',
      'f0c',
      'e0c',
      'document',
      'window',
      'fetch',
      'setInterval',
      'clearInterval',
      `${out.code}; return j0c;`,
    );
    const j0c = runner(
      D,
      p6,
      tA,
      'GW',
      'HW',
      'yW',
      'zW',
      'DW',
      'g0c',
      'f0c',
      'e0c',
      fakeDoc,
      fakeWin,
      fakeFetch,
      fakeSetInterval,
      () => {},
    ) as () => unknown;
    j0c();
    expect(effectFns.length).toBe(1);
    effectFns[0]();
    await new Promise((r) => setTimeout(r, 20));
    expect(intervals.length).toBe(1);
    intervals[0]();
    await new Promise((r) => setTimeout(r, 20));
    expect(refreshCount).toBe(0);
  });

  it('patches Antigravity 2.40.0 Model Selector with dRd scroll wrapper, emptyMessage, and switch effort labels', () => {
    const sample240 = `
      var Dzc=["low","medium","high","xhigh","max"];
      function Ezc(a){switch(a){case "low":return"Low";case "medium":return"Medium";case "high":return"High";case "xhigh":return"Extra";case "max":return"Max"}}
      var Hzc=/^(.*?)\\s*\\((low|medium|high|xhigh|extra\\s+high|max)(?:\\s+thinking)?\\)\\s*$/i;
      var Mzc=/-(low|medium|high|xhigh|max)$/;
      var FU=a=>{if(!a.isCustom)return Gzc.get(a.value)??Izc(a.label)};
      var fmt=(a,b)=>{var c=cW.get(b);if(c)return c=(b=fW(c,a))?c.groupsByKey.get(b.groupKey):void 0,b&&c&&c.byEffort.size>=2?{name:c.displayName,effort:b.effort}:{name:a.label};b=c?FU(a):void 0;return c&&b?{name:c.base,effort:b.effort}:{name:a.label}};
      var nRd=({model:a})=>{if(v.kind==="effortGroup"){return F.createElement($K,{title:v.effortGroup.base},F.createElement(aL,{selected:v.baseActive,disabled:R,"data-testid":"model-selector-effort-group-row",onDesktopClick:()=>{}},F.createElement("span",{"data-testid":"model-selector-effort-group"},v.effortGroup.base)),F.createElement(SK,{side:"right",align:"start",className:"min-w-40 max-w-60"},null));}return F.createElement(TK,{"data-testid":"model-selector-item","data-model-label":Y,selected:P,disabled:R,onClick:()=>{}},null);};
      var oRd=({group:a})=>F.createElement("div",{className:"flex flex-col gap-px"},a.options.map(b=>F.createElement(nRd,{key:b.label,model:b})));
      var sRd=({upgrade:a}={})=>{var {groups:b,refreshModels:c,customModels:d,onAddCustomModel:f,onEditCustomModel:g,showCustomModelHeader:h,bestOfNConfig:k,isModelListLoading:l,emptyMessage:m}=ZU(),n=k?.isBestOfNEnabled??!1,p=a!==void 0&&!n,{available:q,locked:r}=F.useMemo(()=>p?pRd(b):{available:b,locked:[]},[p,b]);if(l)return F.createElement(SQd,{refreshModels:c});var t=b.some(v=>v.options.length>0);a=F.createElement(F.Fragment,null,F.createElement("div",{"data-testid":"model-selector-header",className:"text-sm px-2 pb-1 text-muted-foreground font-medium"},n?"Best of N Models":"Model"),t?q.map(v=>v.options.length>0&&F.createElement(oRd,{key:v.groupName,group:v})):F.createElement("div",{"data-testid":"model-selector-empty",className:"flex flex-col items-center gap-3 px-2 py-4"},F.createElement("span",{className:"text-sm opacity-50 text-center"},m??"No models available"),F.createElement(RQd,{refreshModels:c})),a&&r.length>0&&F.createElement(F.Fragment,null,q.some(v=>v.options.length>0)&&F.createElement(XK,{className:"shrink-0 !mx-0"}),F.createElement(rRd,{planLocked:r,upgrade:a})),h&&F.createElement(WQd,{customModels:d,onAddCustomModel:f,onEditCustomModel:g}));return F.createElement(dRd,null,a)};
    `;
    const out = patchMainJsModelSelector(sample240, 50999, { 'qwen 3': { providerName: 'Qubax' } });
    expect(out.patched).toBe(true);
    expect(out.missed).toEqual([]);
    expect(out.code).toContain('F.createElement(dRd,null,pEl)');
    expect(out.code).toContain('case "minimal":return"Minimal";case "extra":return"Extra";case "low":return"Low";');
    expect(out.code).toContain('collisionBoundary:"viewport",className:"min-w-40 max-w-60"');
    expect(() => new Function(out.code)).not.toThrow();
  });

  it('patches Antigravity 2.41.1 i18n empty message and .split(" ") none-prefixed effort tables', () => {
    const sample241 = `
      var nGc="none low medium high xhigh max".split(" ");
      function oGc(a){switch(a){case "none":return"None";case "low":return"Low";case "medium":return"Medium";case "high":return"High";case "xhigh":return"Extra";case "max":return"Max"}}
      var rGc=/^(.*?)\\s*\\((none|low|medium|high|xhigh|extra\\s+high|max)(?:\\s+thinking)?\\)\\s*$/i;
      var mGc=/-(none|low|medium|high|xhigh|max)$/;
      var FU=a=>{if(!a.isCustom)return Gzc.get(a.value)??Izc(a.label)};
      var fmt=(a,b)=>{var c=cW.get(b);if(c)return c=(b=fW(c,a))?c.groupsByKey.get(b.groupKey):void 0,b&&c&&c.byEffort.size>=2?{name:c.displayName,effort:b.effort}:{name:a.label};b=c?FU(a):void 0;return c&&b?{name:c.base,effort:b.effort}:{name:a.label}};
      var SZd=({model:a})=>{if(v.kind==="effortGroup"){return H.createElement($K,{title:v.effortGroup.base},H.createElement(aL,{selected:v.baseActive,disabled:R,"data-testid":"model-selector-effort-group-row",onDesktopClick:()=>{}},H.createElement("span",{"data-testid":"model-selector-effort-group"},v.effortGroup.base)),H.createElement(SK,{side:"right",align:"start",className:"min-w-40 max-w-60"},null));}return H.createElement(TK,{"data-testid":"model-selector-item","data-model-label":Y,selected:P,disabled:R,onClick:()=>{}},null);};
      var TZd=({group:a})=>H.createElement("div",{className:"flex flex-col gap-px"},a.options.map(b=>H.createElement(SZd,{key:b.label,model:b})));
      var XZd=({upgrade:a}={})=>{var {groups:b,refreshModels:c,customModels:d,onAddCustomModel:f,onEditCustomModel:g,showCustomModelHeader:h,bestOfNConfig:k,isModelListLoading:l,emptyMessage:m}=qV(),n=k?.isBestOfNEnabled??!1,p=a!==void 0&&!n,{available:q,locked:r}=H.useMemo(()=>p?UZd(b):{available:b,locked:[]},[p,b]);if(l)return H.createElement(vZd,{refreshModels:c});var t=b.some(y=>y.options.length>0),u=chrome.i18n.getMessage("1"),v=chrome.i18n.getMessage("2"),x=chrome.i18n.getMessage("3");a=H.createElement(H.Fragment,null,H.createElement("div",{"data-testid":"model-selector-header",className:"flex items-center justify-between"},H.createElement("span",null,n?u:v)),t?q.map(y=>y.options.length>0&&H.createElement(TZd,{key:y.groupName,group:y})):H.createElement("div",{"data-testid":"model-selector-empty",className:"flex flex-col"},H.createElement("span",{className:"text-sm"},m??x),H.createElement(uZd,{refreshModels:c})),h&&H.createElement(yZd,{customModels:d,onAddCustomModel:f,onEditCustomModel:g}));return H.createElement(GZd,null,a)};
    `;
    const out = patchMainJsModelSelector(sample241, 50999, { 'qwen 3': { providerName: 'Qubax' } });
    expect(out.patched).toBe(true);
    expect(out.missed).toEqual([]);
    expect(out.code).toContain('H.createElement(GZd,null,pEl)');
    expect(out.code).toContain('"none minimal low medium high xhigh extra max".split(" ")');
    expect(() => new Function(out.code)).not.toThrow();
  });
});
