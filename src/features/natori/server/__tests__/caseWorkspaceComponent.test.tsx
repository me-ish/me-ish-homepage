// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
// This suite verifies the outer reader/navigation; command panels have separate integration coverage.
vi.mock("../../components/caseWorkspace/CaseWorkPanel",()=>({CaseWorkPanel:()=>null}));
vi.mock("../requireNatoriAdmin", () => ({ resolveNatoriOperator: () => { throw new Error("Unexpected live auth"); } }));
vi.mock("../trustedNatoriOwner", () => ({ resolveTrustedNatoriOwnerId: () => { throw new Error("Unexpected live owner lookup"); } }));
import { buildPreviewRecords } from "../../../../../scripts/natori-case-preview/fixtureReader";
import { CaseWorkspacePreview, type CasePreviewLoader } from "../../components/caseWorkspace/CaseWorkspacePreview";
import { CaseWorkspaceSections } from "../../components/caseWorkspace/CaseWorkspaceSections";
import { deriveCaseReadModel } from "../../lib/caseReadModel";
import type { CaseWorkspaceRecord } from "../../types/caseWorkspace";
import { CaseWorkspaceLoadError } from "../../types/caseWorkspaceLoad";
import * as entryData from "../../data/supabaseCaseEntries";

let records: CaseWorkspaceRecord[];
beforeAll(async () => { records = await buildPreviewRecords(); });
beforeEach(() => { window.history.replaceState(null, "", "/"); vi.spyOn(window,"scrollTo").mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const caseHeading = () => screen.getByRole("heading", { name: "森の表紙イラスト" });
const otherNav = () => within(screen.getByRole("navigation", { name: "案件のほかの画面" }));
const stepList = () => within(screen.getByRole("region", { name: "案件の段階" }));

it("searches the complete collection beyond page one and retains the selected page",async()=>{
 const many=Array.from({length:121},(_,n)=>({...records[0],id:`extra-${n}`,title:`架空大量案件${String(n).padStart(3,"0")}`}));
 render(<CaseWorkspacePreview load={async()=>many} initialSearch="?entry=cases&sort=received&page=3"/>);
 const target=await screen.findByRole("link",{name:/架空大量案件120/});fireEvent.click(target);
 expect(screen.getByRole("heading",{name:"架空大量案件120"})).toBeTruthy();
 fireEvent.click(screen.getByRole("link",{name:"← 案件へ戻る"}));expect(window.location.search).toContain("page=3");
 fireEvent.change(screen.getByRole("searchbox"),{target:{value:"案件010"}});
 expect(window.location.search).not.toContain("page=3");expect(screen.getByRole("link",{name:/架空大量案件010/})).toBeTruthy();
});

it("immediately clears every cached view on an index 401 even if another read never finishes",async()=>{
 vi.spyOn(entryData,"loadCasePersonalEvents").mockResolvedValue([{id:"event",title:"合成個人予定",date:"2026-11-12"}]);
 const notices=vi.spyOn(entryData,"loadCaseNoticeIndex").mockResolvedValue({revision:"a".repeat(32),items:[]});
 const load=vi.fn<CasePreviewLoader>().mockResolvedValueOnce(records).mockImplementation(()=>new Promise(()=>{}));
 render(<CaseWorkspacePreview application entryTools load={load} initialSearch={`?case=${records[0].id}`}/>);
 await screen.findByRole("heading",{name:records[0].title});
 notices.mockRejectedValue(new CaseWorkspaceLoadError("unauthorized"));
 fireEvent(window,new Event("focus"));
 await waitFor(()=>expect(screen.queryByRole("heading",{name:records[0].title})).toBeNull());
 expect(screen.getByRole("alert").textContent).toContain("ログインが切れました");
});

it("protects a personal event draft from being silently moved to another day",async()=>{
 vi.spyOn(entryData,"loadCasePersonalEvents").mockResolvedValue([{id:"event",title:"月末の個人予定",date:"2026-11-30"}]);
 vi.spyOn(entryData,"loadCaseNoticeIndex").mockResolvedValue({revision:"a".repeat(32),items:[]});
 const confirm=vi.spyOn(window,"confirm").mockReturnValue(false);
 render(<CaseWorkspacePreview application entryTools load={async()=>records} initialSearch="?entry=schedule&date=2026-11-30&month=2026-12"/>);
 fireEvent.click(await screen.findByRole("button",{name:"予定「月末の個人予定」を編集"}));
 fireEvent.change(screen.getByRole("textbox",{name:"タイトル"}),{target:{value:"保存前の予定"}});
 fireEvent.click(screen.getByRole("button",{name:/2026-12-01 登録納期/}));
 expect(confirm).toHaveBeenCalledTimes(1);expect(screen.getByRole("heading",{name:/^11\/30（月）の予定$/})).toBeTruthy();
 expect((screen.getByRole("textbox",{name:"タイトル"}) as HTMLInputElement).value).toBe("保存前の予定");
 confirm.mockReturnValue(true);fireEvent.click(screen.getByRole("button",{name:/2026-12-01 登録納期/}));
 expect(screen.getByRole("heading",{name:/^12\/1（火）の予定$/})).toBeTruthy();
 expect(screen.queryByRole("textbox",{name:"タイトル"})).toBeNull();
});

it("retries a failed auxiliary index without treating it as an empty notification list",async()=>{
 vi.spyOn(entryData,"loadCasePersonalEvents").mockResolvedValue([]);
 const notices=vi.spyOn(entryData,"loadCaseNoticeIndex").mockRejectedValueOnce(new CaseWorkspaceLoadError("unavailable")).mockResolvedValue({revision:"a".repeat(32),items:[]});
 render(<CaseWorkspacePreview application entryTools load={async()=>records} initialSearch="?entry=notifications"/>);
 const retry=await screen.findByRole("button",{name:"予定と通知を再読み込み"});
 fireEvent.click(retry);await waitFor(()=>expect(notices).toHaveBeenCalledTimes(2));
 await waitFor(()=>expect(screen.queryByRole("button",{name:"予定と通知を再読み込み"})).toBeNull());
});

it("does not keep retrying personal events that are outside the dedicated acceptance profile",async()=>{
 const events=vi.spyOn(entryData,"loadCasePersonalEvents").mockResolvedValue([]);
 vi.spyOn(entryData,"loadCaseNoticeIndex").mockResolvedValue({revision:"a".repeat(32),items:[]});
 render(<CaseWorkspacePreview application entryTools personalEventsEnabled={false} load={async()=>records} initialSearch="?entry=schedule"/>);
 await screen.findByText("この画面では自分の予定は使えません。");await waitFor(()=>expect(screen.getByRole("status").textContent).toBe("読み込みました"));
 expect(events).not.toHaveBeenCalled();expect(screen.queryByRole("button",{name:"予定と通知を再読み込み"})).toBeNull();
});

it.each(["cases","schedule","notifications"])("shows unavailable quote facts and their transaction review consistently through %s",async entry=>{
  const original=records[0],snapshotId=original.model.snapshotId;
  const model=deriveCaseReadModel({...original.model.facts,projectId:original.id,snapshotId,asOf:original.model.checkedAt,
    quote:{state:"unavailable",reason:"incomplete"}});
  const record={...original,model};
  window.history.replaceState(null,"",`/?entry=${entry}&case=${record.id}&section=overview&date=${record.registeredDueDate}`);
  render(<CaseWorkspacePreview readOnly load={async()=>[record]}/>);
  await screen.findByRole("heading",{name:record.title});
  const guidance=within(screen.getByRole("region",{name:"案件の共通案内"}));
  expect(guidance.getByText("いまの段階：見積の状態が分かりません")).toBeTruthy();
  expect(guidance.getByText("あなた：見積を読み込めませんでした。見積・支払いを開いて見る")).toBeTruthy();
  expect(guidance.queryByText("相談中")).toBeNull();
  expect(guidance.queryByText("見積OK・支払い前")).toBeNull();
  expect(guidance.queryByText(/お客さん：.*支払/)).toBeNull();
  expect(screen.queryByRole("button",{name:/送信|再送|発行/})).toBeNull();
  fireEvent.click(guidance.getByRole("link",{name:"見積・支払いを開く"}));
  expect(window.location.search).toContain("section=transaction");
});

it.each(["cases","schedule","notifications"])("shows unconfirmed payment sharing consistently through %s without changing commands",async entry=>{
  const original=records[6],snapshotId=original.model.snapshotId;
  const model=deriveCaseReadModel({...original.model.facts,projectId:original.id,snapshotId,asOf:original.model.checkedAt,
    notifications:{state:"ready",snapshotId,observedAt:original.model.checkedAt,revision:"no-notice",value:[]}});
  const record={...original,model};
  window.history.replaceState(null,"",`/?entry=${entry}&case=${record.id}&section=transaction&date=${record.registeredDueDate}`);
  render(<CaseWorkspacePreview load={async()=>[record]}/>);
  await screen.findByRole("heading",{name:record.title});
  const guidance=within(screen.getByRole("region",{name:"案件の共通案内"}));
  expect(screen.getByRole("heading",{name:"あなた：支払いリンクのメールが届いたか確認"})).toBeTruthy();
  expect(screen.queryByText(/お客さん：お支払い待ち/)).toBeNull();
  expect(screen.queryByRole("button",{name:/送信|再送|発行/})).toBeNull();
  expect(model.actions.find(a=>a.id==="prepare_payment_notice")?.blockedBy).toContain("link_already_exists");
});

it("lists talks newest first and opens a case on its talk alone",async()=>{
  const talk=records[2],talk2={...records[2],id:"older-talk",title:"前のトーク",display:{...records[2].display,conversation:{...records[2].display.conversation,value:{latestSender:"staff" as const,latestAt:"2026-10-01T03:00:00Z"}}}};
  window.history.replaceState(null,"","/?entry=notifications&q=&month=2026-11");
  render(<CaseWorkspacePreview load={async()=>[records[0],talk2,talk]}/>);
  const list=within(await screen.findByRole("complementary",{name:"トーク"}));
  const rows=list.getAllByRole("link").map(a=>a.id);
  expect(rows).toEqual([`case-${talk.id}`,"case-older-talk"]);
  expect(list.queryByText(records[0].title)).toBeNull();
  expect(list.getByRole("link",{name:new RegExp(talk.title)}).textContent).toContain("お客さんが書きました");
  expect(list.getByRole("link",{name:/前のトーク/}).textContent).toContain("あなたが書きました");
  fireEvent.click(list.getByRole("link",{name:new RegExp(talk.title)}));
  expect(window.location.search).toContain("section=consultation");
  expect(screen.getByRole("heading",{name:"トーク",level:2})).toBeTruthy();
  expect(screen.queryByRole("region",{name:"案件の段階"})).toBeNull();
  expect(screen.getByRole("navigation",{name:"案件のほかの画面",hidden:true}).className).toContain("!hidden");
  fireEvent.click(screen.getByRole("link",{name:/案件を見る/}));
  expect(window.location.search).not.toContain("entry=notifications");
  expect(screen.getByRole("region",{name:"案件の段階"})).toBeTruthy();
  window.history.back();
  await waitFor(()=>expect(window.location.search).toContain("entry=notifications"));
  fireEvent.click(await screen.findByRole("link",{name:"← トークへ戻る"}));
  expect(document.activeElement?.id).toBe(`case-${talk.id}`);
});

it("shows the latest talk line under a talk row and still lists talks when it cannot be read",async()=>{
  vi.spyOn(entryData,"loadCasePersonalEvents").mockResolvedValue([]);
  vi.spyOn(entryData,"loadCaseNoticeIndex").mockResolvedValue({revision:"a".repeat(32),items:[]});
  const talks=vi.spyOn(entryData,"loadCaseTalkPreviews").mockResolvedValue([{projectId:records[2].id,messageId:"m1",excerpt:"ラフ見ました！髪色だけ…",latestSender:"client",latestAt:"2026-10-19T03:00:00Z"}]);
  render(<CaseWorkspacePreview application entryTools load={async()=>records} initialSearch="?entry=notifications"/>);
  expect(await screen.findByText("ラフ見ました！髪色だけ…")).toBeTruthy();
  cleanup();talks.mockRejectedValue(new Error("unavailable"));
  render(<CaseWorkspacePreview application entryTools load={async()=>records} initialSearch="?entry=notifications"/>);
  expect((await screen.findByRole("link",{name:new RegExp(records[2].title)})).textContent).toContain("お客さんが書きました");
  expect(screen.queryByText("ラフ見ました！髪色だけ…")).toBeNull();
});

it("shows who wrote and when for a talk too long for the case snapshot",async()=>{
  vi.spyOn(entryData,"loadCasePersonalEvents").mockResolvedValue([]);
  vi.spyOn(entryData,"loadCaseNoticeIndex").mockResolvedValue({revision:"a".repeat(32),items:[]});
  const long={...records[2],id:"long-talk",title:"長いトーク",display:{...records[2].display,conversation:{state:"unavailable" as const,reason:"incomplete" as const}}};
  vi.spyOn(entryData,"loadCaseTalkPreviews").mockResolvedValue([{projectId:"long-talk",messageId:"m9",excerpt:"続きです",latestSender:"staff",latestAt:"2026-10-20T03:00:00Z"}]);
  render(<CaseWorkspacePreview application entryTools load={async()=>[long]} initialSearch="?entry=notifications"/>);
  await screen.findByText("続きです");
  expect(screen.getByRole("link",{name:/長いトーク/}).textContent).toContain("あなたが書きました");
});

it("keeps separate entry searches, calendar month/date and selection while navigating",async()=>{
  render(<CaseWorkspacePreview load={async()=>records}/>);await screen.findByRole("link",{name:/森の表紙イラスト/});
  fireEvent.change(screen.getByRole("searchbox"),{target:{value:"森"}});
  const nav=within(screen.getByRole("navigation",{name:"主な入口"}));
  fireEvent.click(nav.getByRole("link",{name:"予定"}));
  expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("");
  fireEvent.click(screen.getByRole("button",{name:"次の月"}));
  fireEvent.click(screen.getByRole("button",{name:/2026-11-12 登録納期1件/}));
  fireEvent.click(screen.getByRole("link",{name:/森の表紙イラスト/}));
  fireEvent.click(screen.getByRole("link",{name:"← 11/12（木）の予定へ戻る"}));
  expect(screen.getByRole("heading",{name:"2026年11月"})).toBeTruthy();
  expect(screen.getByRole("heading",{name:/^11\/12（木）の予定$/})).toBeTruthy();
  fireEvent.click(nav.getByRole("link",{name:"案件"}));expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("森");
  fireEvent.click(nav.getByRole("link",{name:"予定"}));expect(screen.getByRole("heading",{name:/^2026年\d+月$/}).textContent).toBe("2026年11月");
});

it.each(["主な入口","スマホの主な入口"])("keeps current filters and selection when returning through the same %s",async label=>{
  render(<CaseWorkspacePreview load={async()=>records}/>);await screen.findByRole("link",{name:/森の表紙イラスト/});
  fireEvent.change(screen.getByRole("searchbox"),{target:{value:"森"}});fireEvent.click(within(screen.getByRole("group",{name:"対応で絞り込む"})).getByRole("button",{name:/^自分の番/}));
  fireEvent.click(screen.getByRole("link",{name:/森の表紙イラスト/}));
  fireEvent.click(within(screen.getByRole("navigation",{name:label})).getByRole("link",{name:"案件"}));
  expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("森");
  expect(within(screen.getByRole("group",{name:"対応で絞り込む"})).getByRole("button",{name:/^自分の番/}).getAttribute("aria-pressed")).toBe("true");
  expect(document.activeElement?.id).toBe(`case-${records[0].id}`);
});

it("keeps evidence readable while the pause view omits every command panel",async()=>{
  render(<CaseWorkspacePreview load={async()=>records} application readOnly initialSearch={`?case=${records[0].id}&section=transaction`}/>);
  await screen.findByRole("heading",{name:"森の表紙イラスト"});
  expect(screen.getByText("いまは見るだけです。送信や保存はできません。")).toBeTruthy();
  expect(screen.getByText("いまは見るだけです。送信や保存はできません。")).toBeTruthy();
  expect(screen.queryByRole("button",{name:/送信|発行|照合|保存/})).toBeNull();
  expect(screen.getByRole("region",{name:"案件の共通案内"}).textContent).toContain("見積OK・支払い前");
});

it("does not report zero calendar counts before a read or after it fails",async()=>{
  window.history.replaceState(null,"","/?entry=schedule&month=2026-11");
  let fail!:(reason:Error)=>void;
  render(<CaseWorkspacePreview load={()=>new Promise((_resolve,reject)=>{fail=reject;})}/>);
  expect(screen.getByRole("button",{name:"2026-11-12 登録納期件数未確認"})).toBeTruthy();
  expect(screen.getByText("件数を読み込み中",{exact:true})).toBeTruthy();
  await act(async()=>fail(new Error("synthetic read failure")));
  expect(screen.getByRole("button",{name:"2026-11-12 登録納期件数未確認"})).toBeTruthy();
  expect(screen.queryByRole("button",{name:"2026-11-12 登録納期0件"})).toBeNull();
  expect(screen.queryByText("0案件",{exact:true})).toBeNull();
});

it("opens one common case from the list and keeps filters and focus on returning", async () => {
  render(<CaseWorkspacePreview load={async () => records} />);
  await screen.findByRole("link", { name: /森の表紙イラスト.*依頼者A/ });
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "森" } });
  fireEvent.click(within(screen.getByRole("group",{name:"対応で絞り込む"})).getByRole("button",{name:/^自分の番/}));
  fireEvent.click(screen.getByRole("link", { name: /森の表紙イラスト.*依頼者A/ }));
  expect(caseHeading()).toBe(document.activeElement);
  expect(window.location.search).toContain("section=transaction");
  expect(stepList().getByRole("link", { name: /^支払い/ }).getAttribute("aria-current")).toBe("step");
  fireEvent.click(stepList().getByRole("link", { name: /^制作/ }));
  expect(window.location.search).toContain("section=production");
  expect(screen.getByRole("heading", { name: "制作・納品" })).toBe(document.activeElement);
  fireEvent.click(stepList().getByRole("link", { name: /^相談/ }));
  for (const label of ["履歴", "その他"]) fireEvent.click(otherNav().getByRole("link", { name: label }));
  expect(caseHeading()).toBeTruthy();
  fireEvent.click(screen.getByRole("link", { name: "← 案件へ戻る" }));
  expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("森");
  expect(within(screen.getByRole("group",{name:"対応で絞り込む"})).getByRole("button",{name:/^自分の番/}).getAttribute("aria-pressed")).toBe("true");
  expect(document.activeElement?.id).toBe(`case-${records[0].id}`);
  const search=screen.getByRole("searchbox");
  search.focus();
  fireEvent.change(search,{target:{value:"森の"}});
  expect(document.activeElement).toBe(search);
  fireEvent.change(search,{target:{value:"森の表"}});
  expect(document.activeElement).toBe(search);
});

it("restores a deep link after data arrives and responds to browser history state", async () => {
  window.history.replaceState(null, "", `/?entry=schedule&case=${records[0].id}&section=history&date=2026-11-12`);
  let resolve!: (value: readonly CaseWorkspaceRecord[]) => void;
  render(<CaseWorkspacePreview load={() => new Promise(done => { resolve = done; })} />);
  await act(async () => { resolve(records); });
  expect(caseHeading()).toBe(document.activeElement);
  expect(otherNav().getByRole("link", { name: "履歴" }).getAttribute("aria-current")).toBe("page");
  act(() => { window.history.replaceState(null, "", "/?entry=cases&q=雲"); window.dispatchEvent(new PopStateEvent("popstate")); });
  expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("雲");
  expect(screen.queryByRole("heading", { name: "森の表紙イラスト" })).toBeNull();
});

it("retains known facts after refresh failure and recovers through the actual loader", async () => {
  window.history.replaceState(null, "", `/?case=${records[0].id}&filter=all`);
  const load = vi.fn<CasePreviewLoader>(async mode => { if (mode === "failed") throw new Error("Synthetic failure"); return records; });
  render(<CaseWorkspacePreview load={load} />);
  await screen.findByRole("heading", { name: "森の表紙イラスト" });
  fireEvent.change(screen.getByLabelText("架空データの取得状態"), { target: { value: "failed" } });
  expect((await screen.findByRole("alert")).textContent).toContain("前に読み込んだ内容");
  expect(caseHeading()).toBeTruthy();
  expect(screen.getByText("前に読み込んだ時の段階：見積OK・支払い前")).toBeTruthy();
  expect(screen.getByText(`前回：${records.length}案件`,{exact:true})).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "再読み込み" }));
  await waitFor(() => expect(load).toHaveBeenCalledTimes(3));
  fireEvent.change(screen.getByLabelText("架空データの取得状態"), { target: { value: "normal" } });
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});

it("distinguishes an initial failed read from an empty case list", async () => {
  render(<CaseWorkspacePreview load={async () => { throw new Error("Synthetic failure"); }} />);
  expect((await screen.findByRole("alert")).textContent).toContain("最新の情報を読み込めませんでした");
  expect(screen.queryByText("この条件の案件はありません。")).toBeNull();
});

it("ignores a superseded read even when a loader does not honor abort", async () => {
  const pending: { signal: AbortSignal; resolve: (value: readonly CaseWorkspaceRecord[]) => void }[] = [];
  const load: CasePreviewLoader = (_mode, signal) => new Promise(resolve => pending.push({ signal, resolve }));
  render(<CaseWorkspacePreview load={load} />);
  fireEvent.change(screen.getByLabelText("架空データの取得状態"), { target: { value: "partial" } });
  expect(pending[0].signal.aborted).toBe(true);
  await act(async () => { pending[1].resolve([records[2]]); });
  await screen.findByRole("link", { name: /雲のアイコン/ });
  await act(async () => { pending[0].resolve([records[0]]); });
  expect(screen.queryByRole("link", { name: /森の表紙イラスト/ })).toBeNull();
});

it("presents unmatched acceptance consistently in overview and history", () => {
  const record = records[0], quote = record.model.facts.quote;
  if (quote.state !== "ready" || !quote.value.acceptance) throw new Error("Accepted fixture required");
  const mismatched = { ...record, model: deriveCaseReadModel({ ...record.model.facts,
    projectId: record.id, snapshotId: record.model.snapshotId, asOf: record.model.checkedAt,
    quote: { ...quote, value: { ...quote.value, acceptance: { ...quote.value.acceptance, version: 99 } } },
  }) };
  const view = render(<CaseWorkspaceSections record={mismatched} section="overview" overviewPart="decided" />);
  // 要確認 is a badge that always says 「要確認」 in words; read aloud it is one sentence 「要確認：…」.
  const needsCheck = (text: string) => Array.from(document.querySelectorAll("span")).filter(span => span.textContent === `要確認：${text}`);
  expect(screen.getByText(/でOK/)).toBeTruthy();
  expect(needsCheck("どの見積へのOKか分かりません")).toHaveLength(1);
  view.rerender(<CaseWorkspaceSections record={mismatched} section="history" />);
  expect(screen.getByText("OKの記録")).toBeTruthy();
  expect(needsCheck("どの見積へのOKか分かりません")).toHaveLength(1);
  expect(document.querySelector("form")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});

it.each(["unauthorized","scope_unavailable"] as const)("clears every previously displayed fact on %s and hides fixture controls in the application",async kind=>{
  const load=vi.fn<CasePreviewLoader>().mockResolvedValueOnce(records).mockRejectedValueOnce(new CaseWorkspaceLoadError(kind));
  render(<CaseWorkspacePreview load={load} application initialSearch={`?case=${records[0].id}&section=history`} today="2026-10-21" basePath="/natori/dashboard/cases" />);
  await screen.findByRole("heading",{name:"森の表紙イラスト"});
  expect(screen.queryByLabelText("架空データの取得状態")).toBeNull();
  expect(stepList().getByRole("link",{name:/^見積/}).getAttribute("href")).toMatch(/^\/natori\/dashboard\/cases\?/);
  fireEvent(window,new Event("focus"));
  expect((await screen.findByRole("alert")).textContent).toMatch(/ログインが切れました|このアカウントでは案件を表示できません/);
  expect(screen.queryByRole("heading",{name:"森の表紙イラスト"})).toBeNull();
  expect(screen.queryByText("￥40,000")).toBeNull();
});

it("acceptance personal events never enable the unrelated case-registration form",async()=>{
 const target={profile:"local",ref:"local",project:"local-fixture",url:"http://localhost:4193",origin:"http://localhost:4195",run:"44444444-4444-4444-8444-444444444444",startsAt:"2026-01-01T00:00:00Z",endsAt:"2099-01-01T00:00:00Z"};
 vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL",target.url);vi.stubEnv("NEXT_PUBLIC_NATORI_CASE_ACCEPTANCE_TARGET",JSON.stringify(target));
 try{
  vi.spyOn(entryData,"loadCasePersonalEvents").mockResolvedValue([]);
  vi.spyOn(entryData,"loadCaseNoticeIndex").mockResolvedValue({revision:"a".repeat(32),items:[]});
  render(<CaseWorkspacePreview application entryTools personalEventsEnabled load={async()=>records} initialSearch="?entry=cases"/>);
  await waitFor(()=>expect(screen.getByRole("status").textContent).toBe("読み込みました"));
  expect(screen.queryByRole("region",{name:"新しい案件の登録"})).toBeNull();
 }finally{vi.unstubAllEnvs();}
});

it.each(["主な入口","スマホの主な入口"])("opens the public pages from the %s and returns to the same entry",async label=>{
  render(<CaseWorkspacePreview load={async()=>records} initialSearch="?entry=cases"/>);await screen.findByRole("link",{name:/森の表紙イラスト/});
  fireEvent.click(within(screen.getByRole("navigation",{name:label})).getByRole("link",{name:"ページ"}));
  expect(window.location.search).toContain("utility=pages");
  const pages=within(screen.getByRole("region",{name:"公開ページ"}));
  expect(pages.getAllByRole("link",{name:"編集する"}).map(a=>a.getAttribute("href"))).toEqual(["/natori/portfolio/edit","/natori/links/edit"]);
  expect(pages.getAllByRole("link",{name:/見る/}).map(a=>[a.getAttribute("href"),a.getAttribute("target")])).toEqual([["/natori/portfolio","_blank"],["/natori/links","_blank"]]);
  expect(pages.getByRole("link",{name:/実績/}).getAttribute("href")).toBe("/natori/results");
  expect(within(screen.getByRole("navigation",{name:label})).getByRole("link",{name:"ページ"}).getAttribute("aria-current")).toBe("page");
  fireEvent.click(within(screen.getByRole("navigation",{name:label})).getByRole("link",{name:"案件"}));
  expect(window.location.search).not.toContain("utility=pages");
  expect(screen.queryByRole("region",{name:"公開ページ"})).toBeNull();
});

it("opens the case list on the staff's own turn",async()=>{
  render(<CaseWorkspacePreview load={async()=>records} initialSearch=""/>);
  await screen.findByRole("link",{name:/森の表紙イラスト.*依頼者A.*あなた：支払いリンクを送る/});
  expect(within(screen.getByRole("group",{name:"対応で絞り込む"})).getByRole("button",{name:/^自分の番/}).getAttribute("aria-pressed")).toBe("true");
  expect(screen.queryByRole("link",{name:/月のプロフィール画像/})).toBeNull();
  fireEvent.click(within(screen.getByRole("group",{name:"対応で絞り込む"})).getByRole("button",{name:/^すべて/}));
  expect(window.location.search).toContain("filter=all");
  expect(screen.getByRole("link",{name:/月のプロフィール画像/})).toBeTruthy();
});
it("shows no turn chips on the schedule",async()=>{
  render(<CaseWorkspacePreview load={async()=>records} initialSearch="?entry=schedule&filter=staff"/>);
  await screen.findByRole("heading",{level:1});
  expect(screen.queryByRole("group",{name:"対応で絞り込む"})).toBeNull();
});
it("leads the case list with the staff's own turn and folds the client's turn into short rows",async()=>{
  render(<CaseWorkspacePreview load={async()=>records} initialSearch="?filter=all"/>);
  const mine=await screen.findByRole("link",{name:/森の表紙イラスト.*依頼者A.*あなた：支払いリンクを送る/});
  const theirs=within(screen.getByRole("region",{name:"お客さんの番"}));
  expect(theirs.getByRole("link",{name:/月のプロフィール画像/})).toBeTruthy();
  expect(theirs.queryByRole("link",{name:/森の表紙イラスト/})).toBeNull();
  expect(mine.compareDocumentPosition(screen.getByRole("region",{name:"お客さんの番"}))&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(within(screen.getByRole("group",{name:"対応で絞り込む"})).getByRole("button",{name:/^お客さんの番/}));
  expect(window.location.search).toContain("filter=client");
  expect(screen.queryByRole("region",{name:"お客さんの番"})).toBeNull();
  expect(screen.queryByRole("link",{name:/森の表紙イラスト/})).toBeNull();
});

it("opens one その他 item at a time and returns to the menu",async()=>{
  render(<CaseWorkspacePreview load={async()=>records} initialSearch={`?case=${records[0].id}&section=overview`}/>);
  const menu=await screen.findByRole("list",{name:"その他のメニュー"});
  expect(screen.queryByRole("heading",{name:"決まったこと",level:3})).toBeNull();
  fireEvent.click(within(menu).getByRole("button",{name:/決まったこと/}));
  expect(screen.queryByRole("list",{name:"その他のメニュー"})).toBeNull();
  expect(screen.getByRole("heading",{name:"決まったこと",level:3})).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"← その他に戻る"}));
  expect(screen.getByRole("list",{name:"その他のメニュー"})).toBeTruthy();
});
it("keeps the case list when a pages link opens where workspace tools are off",async()=>{
  render(<CaseWorkspacePreview load={async()=>records} application initialSearch="?utility=pages&filter=all"/>);
  await screen.findByRole("link",{name:/森の表紙イラスト/});
  expect(screen.getByRole("complementary",{name:"案件"}).parentElement?.classList.contains("hidden")).toBe(false);
});
it("swaps the phone bottom bar for the case's own history and other links, and consultation opens from its step",async()=>{
  render(<CaseWorkspacePreview load={async()=>records} initialSearch={`?case=${records[0].id}`}/>);
  await screen.findByRole("heading",{name:"森の表紙イラスト"});
  expect(screen.getByRole("navigation",{name:"スマホの主な入口"}).classList.contains("hidden")).toBe(true);
  const caseNav=within(screen.getByRole("navigation",{name:"案件のほかの画面"}));
  expect(caseNav.queryByRole("link",{name:/相談/})).toBeNull();
  fireEvent.click(stepList().getByRole("link",{name:/^相談/}));
  expect(window.location.search).toContain("section=consultation");
  fireEvent.click(screen.getByRole("link",{name:"← 案件へ戻る"}));
  expect(screen.getByRole("navigation",{name:"スマホの主な入口"}).classList.contains("hidden")).toBe(false);
});

it("opens a finished consultation as a sheet over the steps and closes it back to the current step",async()=>{
  render(<CaseWorkspacePreview load={async()=>records} initialSearch={`?entry=cases&case=${records[0].id}&section=transaction`}/>);
  await screen.findByRole("heading",{name:"森の表紙イラスト"});
  fireEvent.click(stepList().getByRole("link",{name:/^相談/}));
  expect(window.location.search).toContain("section=consultation");
  expect(stepList().queryByRole("link",{current:"step"})).toBeNull();
  fireEvent.click(screen.getByRole("link",{name:/^閉じる/}));
  expect(window.location.search).toContain("section=transaction");
  fireEvent.click(stepList().getByRole("link",{name:/^相談/}));
  fireEvent.keyDown(screen.getByRole("heading",{name:"相談",level:2}),{key:"Escape"});
  expect(window.location.search).toContain("section=transaction");
  expect(screen.queryByRole("link",{name:/^閉じる/})).toBeNull();
});


it("tells staff to check an old-path paid link in Stripe instead of listing it as work",()=>{
 const paid=records.find(row=>row.model.facts.payment.state==="ready");
 if(!paid||paid.model.facts.payment.state!=="ready")throw new Error("fixture needs a paid case");
 const {snapshotId,observedAt,revision}=paid.model.facts.payment;
 const withLink=(source:"ledger"|"legacy_projection",providerState:"active"|"unverified"):CaseWorkspaceRecord=>({...paid,model:{...paid.model,facts:{...paid.model.facts,link:{state:"ready",snapshotId,observedAt,revision,value:{
  id:"link-1",projectId:paid.id,revision:"r1",recordedAt:observedAt,source,quoteId:null,quoteVersion:null,generation:null,deadlineRevision:"d1",money:null,expiresAt:null,state:"active",providerState}}}}});
 render(<CaseWorkspaceSections record={withLink("legacy_projection","unverified")} section="transaction" step="payment"/>);
 expect(screen.getByText(/Stripe の管理画面でこの支払いリンクが「無効」になっているか見てください/)).toBeTruthy();
 cleanup();render(<CaseWorkspaceSections record={withLink("ledger","active")} section="transaction" step="payment"/>);
 expect(screen.queryByText(/Stripe の管理画面で/)).toBeNull();
});
