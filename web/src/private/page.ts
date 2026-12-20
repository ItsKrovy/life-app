// Static markup only. Every request for a key wrap, a head or a revision
// goes through the existing authenticated vault handlers.
export const workspacePage = `<!doctype html>
<html lang="mn"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Life · Миний хувийн орон зай</title>
<link rel="stylesheet" href="/life-private/workspace.css">
<script defer src="/life-private/workspace.js"></script></head>
<body>
<header hidden id="tools">
  <span id="state" role="status"></span>
  <button type="button" id="review">SMS ба тайлан</button>
  <button type="button" id="refresh">Шинэчлэх</button>
  <button type="button" class="primary" id="save" disabled>Хадгалах</button>
  <button type="button" id="lock">Түгжих</button>
</header>
<dialog id="preview" aria-labelledby="preview-title">
  <h2 id="preview-title">SMS ба тайлан</h2>
  <p id="report"></p>
  <button type="button" id="cancel">Болих</button>
  <button type="button" class="primary" id="confirm">Шифрлэж хадгалах</button>
</dialog>
<main id="gate">
  <form id="unlock" autocomplete="off">
    <strong>Life</strong>
    <h1>Миний хувийн орон зай</h1>
    <p>Мэдээллээ энэ төхөөрөмж дээр тайлж нээнэ.</p>
    <label>Нууц үг<input id="password" type="password" autocomplete="off" maxlength="1024" required></label>
    <label>Secret Key<input id="secret" type="password" autocomplete="off" minlength="51" maxlength="51" required></label>
    <button class="primary" id="enter" type="submit">Нүүр рүү орох</button>
    <p id="error" role="alert"></p>
    <a href="/api/security-v2/portal#vault">Нэвтрэх, сан сэргээх, SMS шалгах</a>
  </form>
</main>
</body></html>`;
