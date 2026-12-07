/* global document, window, navigator */
/* 片单 · 仓库入口按钮
 * ⚠️ CSP 为 script-src 'self'，本文件是外部脚本；index.html 不得再写内联 <script>。
 * ⚠️ 仓库地址由服务端从 repo-links.js 注入到 data-repo-url，前端不硬编码、不向外部发请求。
 * ⚠️ 局域网 IP 是非安全上下文，navigator.clipboard 可能不可用，必须保留 execCommand 降级。
 */
(function () {
  'use strict';

  const badge = document.getElementById('fn-repo-badge');
  const btn = document.getElementById('fn-repo-badge-btn');
  const modal = document.getElementById('fn-repo-modal');
  const input = document.getElementById('fn-repo-url');
  const tip = document.getElementById('fn-repo-tip');
  const closeBtn = document.getElementById('fn-repo-close');
  const copyBtn = document.getElementById('fn-repo-copy');
  if (!badge || !btn || !modal || !input) return;

  const repoUrl = String(badge.dataset.repoUrl || '').trim();
  if (!/^https:\/\//.test(repoUrl)) {
    badge.classList.add('is-hidden');
    return;
  }
  input.value = repoUrl;

  function showModal() {
    modal.classList.remove('is-hidden');
    tip.textContent = '';
    input.focus();
    input.select();
  }
  function hideModal() {
    modal.classList.add('is-hidden');
  }

  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    let opened = null;
    try { opened = window.open(repoUrl, '_blank', 'noopener,noreferrer'); } catch { opened = null; }
    if (!opened) showModal();
  });

  if (closeBtn) closeBtn.addEventListener('click', hideModal);
  modal.addEventListener('click', (e) => { if (e.target === modal) hideModal(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.classList.contains('is-hidden')) hideModal();
  });

  if (copyBtn) copyBtn.addEventListener('click', () => {
    const done = () => { tip.textContent = '已复制，请粘贴到浏览器地址栏'; };
    const fail = () => {
      input.focus();
      input.select();
      tip.textContent = '未能自动复制，请手动复制选中文本';
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(repoUrl).then(done, fail);
    } else {
      try { input.select(); document.execCommand('copy') ? done() : fail(); }
      catch { fail(); }
    }
  });
})();
