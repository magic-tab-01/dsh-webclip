/**
 * Web clip — browser half.
 *
 * Contributes a global left-sidebar entry (`sidebar.panellist`) whose id is
 * shared with the central panel (`main`), so clicking the entry selects the
 * panel. The panel clips a web page through the Host's `/clips` route and lists
 * the saved clips with copy-Markdown and delete actions.
 */
window.__ModuleLoader__.load({
  id: '@magic_01/webclip',
  factory(require) {
    const React = require('react');
    const { useState, useEffect, useCallback } = React;
    const h = React.createElement;

    const PANEL_ID = 'webclip';
    const NS = 'webclip';

    // ---- dictionaries -----------------------------------------------------

    const EN = {
      panel: 'Web clip',
      headerSub: 'Clip web pages by URL',
      urlPlaceholder: 'https://example.com',
      clip: 'Clip',
      clipping: 'Clipping…',
      emptyState: 'No clips yet. Paste a URL above and click Clip.',
      openHtml: 'Open original',
      deleteClip: 'Delete',
      untitled: 'Untitled',
      loadError: 'Failed to load clips',
    };

    const ZH = {
      panel: '剪藏',
      headerSub: '按网址剪藏网页',
      urlPlaceholder: 'https://example.com',
      clip: '剪藏',
      clipping: '剪藏中…',
      emptyState: '还没有剪藏，在上方粘贴网址并点击“剪藏”。',
      openHtml: '打开原文',
      deleteClip: '删除',
      untitled: '未命名',
      loadError: '加载剪藏失败',
    };

    const CSS = [
      '.dswc-root{display:flex;flex-direction:column;height:100%;min-height:0;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);font-family:inherit;font-size:14px}',
      '.dswc-header{flex:none;padding:20px 24px 16px;border-bottom:1px solid var(--dsw-alias-border-l1)}',
      '.dswc-title{font-size:18px;font-weight:600;margin:0}',
      '.dswc-sub{color:var(--dsw-alias-label-secondary);font-size:13px;margin:4px 0 0}',
      '.dswc-body{flex:1;min-height:0;overflow:auto;padding:16px 24px 24px}',
      '.dswc-form{display:flex;gap:8px;margin-bottom:14px}',
      '.dswc-input{flex:1;min-width:0;height:36px;padding:0 12px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:14px;box-sizing:border-box}',
      '.dswc-input:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}',
      '.dswc-btn{flex:none;height:36px;padding:0 16px;border-radius:8px;border:none;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-inverted);font-size:14px;font-weight:500;cursor:pointer}',
      '.dswc-btn:hover{background:var(--dsw-alias-button-primary-hover)}',
      '.dswc-btn:disabled{opacity:.6;cursor:default}',
      '.dswc-error{color:var(--dsw-alias-state-error-primary);margin-bottom:12px;font-size:13px}',
      '.dswc-empty{color:var(--dsw-alias-label-secondary);text-align:center;padding:48px 0}',
      '.dswc-list{display:flex;flex-direction:column;gap:10px}',
      '.dswc-card{border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);padding:12px 14px}',
      '.dswc-card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}',
      '.dswc-card-title{font-weight:600;word-break:break-all}',
      '.dswc-card-url{color:var(--dsw-alias-label-secondary);font-size:12px;word-break:break-all;margin-top:2px}',
      '.dswc-card-meta{color:var(--dsw-alias-label-secondary);font-size:12px;margin-top:4px}',
      '.dswc-card-body{white-space:pre-wrap;word-break:break-word;margin-top:10px;padding-top:10px;border-top:1px solid var(--dsw-alias-border-l1);font-size:13px;color:var(--dsw-alias-label-primary);max-height:360px;overflow:auto}',
      '.dswc-actions{display:flex;gap:6px;flex:none}',
      '.dswc-mini{display:inline-flex;align-items:center;justify-content:center;height:28px;padding:0 10px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-primary);font-size:12px;cursor:pointer;text-decoration:none;box-sizing:border-box;white-space:nowrap}',
      '.dswc-mini:hover{background:var(--dsw-alias-bg-layer-2)}',
      '.dswc-mini.danger:hover{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}',
    ].join('\n');

    function ClipIcon({ size }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 64 64', 'aria-hidden': true,
        fill: 'none', stroke: 'currentColor', strokeWidth: 3.4, strokeLinecap: 'round', strokeLinejoin: 'round',
      },
        h('rect', { x: 11, y: 7, width: 42, height: 50, rx: 6 }),
        h('path', { d: 'M11 20h42' }),
        h('path', { d: 'M22 31h20' }),
        h('path', { d: 'M22 40h20' }),
        h('path', { d: 'M22 49h12' }),
        h('path', { d: 'M34 20h13l-6.5 8z' }));
    }

    function api(action, payload) {
      const q = new URLSearchParams({ action, ...(payload || {}) }).toString();
      return fetch('/clips?' + q).then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + res.status));
        return data;
      });
    }

    function fmtTime(ms) {
      try { return new Date(ms).toLocaleString(); } catch (e) { return ''; }
    }

    function ClipApp({ t }) {
      const [clips, setClips] = useState([]);
      const [url, setUrl] = useState('');
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState('');

      const refresh = useCallback(async () => {
        try { setClips(await api('list')); }
        catch (e) { setError(t('loadError') + ': ' + (e && e.message || e)); }
      }, [t]);

      useEffect(() => { refresh(); }, [refresh]);

      async function doClip() {
        const target = url.trim();
        if (!target || busy) return;
        setBusy(true); setError('');
        try {
          const clip = await api('clip', { url: target });
          setClips((list) => [clip, ...list.filter((c) => c.id !== clip.id)]);
          setUrl('');
        } catch (e) {
          setError(e && e.message ? e.message : String(e));
        } finally { setBusy(false); }
      }

      async function doDelete(id) {
        try { await api('delete', { id }); setClips((list) => list.filter((c) => c.id !== id)); }
        catch (e) { setError(e && e.message ? e.message : String(e)); }
      }

      async function openHtml(clip) {
        try {
          await api('open', { id: clip.id });
        } catch (e) {
          window.location.assign('/clips?action=html&id=' + encodeURIComponent(clip.id));
        }
      }

      function card(clip) {
        return h('div', { className: 'dswc-card', key: clip.id },
          h('div', { className: 'dswc-card-head' },
            h('div', null,
              h('div', { className: 'dswc-card-title' }, clip.title || t('untitled')),
              h('div', { className: 'dswc-card-url' }, clip.url),
              h('div', { className: 'dswc-card-meta' }, fmtTime(clip.savedAt))),
            h('div', { className: 'dswc-actions' },
              h('button', { type: 'button', className: 'dswc-mini', onClick: () => openHtml(clip) },
                t('openHtml')),
              h('button', { type: 'button', className: 'dswc-mini danger', onClick: () => doDelete(clip.id) },
                t('deleteClip')))),
          h('div', { className: 'dswc-card-body' }, clip.summary || ''));
      }

      return h('div', { className: 'dswc-root' },
        h('style', null, CSS),
        h('div', { className: 'dswc-header' },
          h('div', { className: 'dswc-title' }, t('panel')),
          h('div', { className: 'dswc-sub' }, t('headerSub'))),
        h('div', { className: 'dswc-body' },
          h('div', { className: 'dswc-form' },
            h('input', {
              className: 'dswc-input', type: 'text', placeholder: t('urlPlaceholder'),
              value: url, onChange: (e) => setUrl(e.target.value),
              onKeyDown: (e) => { if (e.key === 'Enter') doClip(); },
            }),
            h('button', { type: 'button', className: 'dswc-btn', disabled: busy, onClick: doClip },
              busy ? t('clipping') : t('clip'))),
          error ? h('div', { className: 'dswc-error' }, error) : null,
          clips.length === 0
            ? h('div', { className: 'dswc-empty' }, t('emptyState'))
            : h('div', { className: 'dswc-list' }, clips.map(card))));
    }

    // ---- plugin entry -----------------------------------------------------

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en: EN, zh: ZH }), 'webclip: dictionaries');
        const t = ctx.locale.bind(NS);
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID, locale: NS }, ClipApp));
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: PANEL_ID, order: 30, label: () => t('panel'), locale: NS,
        }, ClipIcon));
      },
    };
  },
});
