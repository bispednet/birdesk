import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import { publicIdentity, readIdentity } from "../src/identity.mjs";

const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFgAI/ScL1pwAAAABJRU5ErkJggg==";

test("shop branding never falls back to another workshop, with developer credit limited to the footer",()=>{
  const page=readFileSync(new URL("../src/public.tsx",import.meta.url),"utf8");
  assert.match(page,/<footer[\s\S]*?© .*?bisped · birdesk[\s\S]*?<\/footer>/);
  assert.doesNotMatch(page.replace(/© .*?bisped · birdesk/,""),/bisped/i);
  assert.match(page,/alt=\{shop\.name \|\| "birdesk"\}/);
  assert.equal(publicIdentity({name:"Demo"}).logo,"");
});

test("the public shop profile omits private fields and accepts only a bounded inline PNG and HTTPS links",()=>{
  assert.deepEqual(publicIdentity({
    name:" Workshop demo ", tagline:"Service", logo_data_url:png, vat:"private", address:"private",
    terms_url:"https://example.test/terms", website_url:"https://example.test", support_url:"https://example.test/help",
  }),{name:"Workshop demo",tagline:"Service",logo:png,website:"https://example.test/",
    terms:"https://example.test/terms",support:"https://example.test/help"});
  for (const bad of ["/relative","http://example.test","https://user@example.test","https://example.test/a b",
    "https://example.test/x\\y","data:text/html,test","https://example.test/"+"x".repeat(2050)]) {
    assert.equal(publicIdentity({terms_url:bad}).terms,"");
  }
  for (const bad of ["https://example.test/image.png","data:image/svg+xml,<svg/>",png+"x".repeat(132000)]) {
    assert.equal(publicIdentity({logo_data_url:bad}).logo,"");
  }
});

test("the request is anonymous and older servers leave the portal neutral",async t=>{
  t.mock.method(globalThis,"fetch",async(path,options)=>{
    assert.equal(path,"/smartassist/api/identity");
    assert.equal(options.credentials,"omit");
    assert.equal(options.referrerPolicy,"no-referrer");
    assert.equal(options.redirect,"error");
    assert.equal(options.mode,"same-origin");
    return new Response(null,{status:404});
  });
  assert.deepEqual(await readIdentity(),{name:"",tagline:"",website:"",terms:"",logo:"",support:""});
});
