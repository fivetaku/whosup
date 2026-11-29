// Codex 어댑터: 아직 창이 Codex 기록·화면을 읽지 않는다 — 기능 표시가 모두 꺼져 있어 대화 탭 대신 터미널 탭을 쓴다.
// 기능을 켤 때 그 기능의 함수(chatFromLines·metaFromLines·askFromScreen·listCommands·modelFromLines·effortFromLines)를 함께 둔다.
export const caps = Object.freeze({ chat: false, stats: false, ask: false, commands: false, model: false, control: false })
