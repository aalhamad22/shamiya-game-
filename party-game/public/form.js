// The question form, shared by the friends' page and the back end.
import { el, say, uuid, TYPE_NAMES, mediaUrl } from './common.js';
const MAX_VIDEO = 100e6;

async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = el('canvas', { width: Math.round(img.naturalWidth * k), height: Math.round(img.naturalHeight * k) });
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
    const b = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.85));
    if (!b) throw 0;
    return b;
  } catch { throw new Error('This photo could not be opened. Try a JPG or a screenshot of it.'); } finally { URL.revokeObjectURL(url); }
}

// onSave receives { ...question, file? }. Pass `q` to edit an existing question.
export function questionForm({ q = null, by = '', askName = true, saveLabel, onSave, onCancel }) {
  let type = q?.type || 'choice', media = q?.media || null, file = q?.file ? new Blob([q.file.bytes], { type: q.media.mime }) : null, picking = false;
  let correct = q?.correct ?? 0;
  let opts = q && q.type !== 'tf' ? [...q.options] : ['', '', '', ''];
  const form = el('form.card', { noValidate: true });
  const err = el('p.err', { role: 'alert' });
  const text = el('textarea', { id: 'f-text', rows: 2, dir: 'auto', maxLength: 400, value: q?.text || '', placeholder: 'Who is this? / What happened next?' });
  const story = el('textarea', { id: 'f-story', rows: 2, dir: 'auto', maxLength: 1000, value: q?.story || '' });
  const name = el('input', { id: 'f-by', dir: 'auto', maxLength: 40, value: q?.by || by, autocomplete: 'name' });
  const secs = el('select', { id: 'f-secs' }, [10, 15, 20, 30, 45, 60].map((s) => el('option', { value: s }, `${s} seconds`)));
  secs.value = String(q?.seconds || 20); if (!secs.value) secs.value = '20';
  const answers = el('div.field'), mediaBox = el('div.field');

  function drawAnswers() {
    answers.replaceChildren();
    if (type === 'tf') {
      answers.append(el('strong', {}, 'The right answer is'), el('div.row', {}, ['True', 'False'].map((t, i) =>
        el('button', { type: 'button', className: correct === i ? 'main' : 'plain', 'aria-pressed': String(correct === i), onclick() { correct = i; drawAnswers(); } }, t))));
      return;
    }
    answers.append(el('strong', {}, type === 'sort' ? 'Items, in the right order (first to last)' : 'Answers. Tap the tick next to the right one'));
    opts.forEach((o, i) => answers.append(el('div.opt', {},
      type === 'sort' ? el('span.num', {}, String(i + 1))
        : el('button.mark', { type: 'button', 'aria-pressed': String(correct === i), 'aria-label': `Answer ${i + 1} is right`, onclick() { correct = i; drawAnswers(); } }, '✓'),
      el('input', { dir: 'auto', maxLength: 120, value: o, 'aria-label': type === 'sort' ? `Item ${i + 1}` : `Answer ${i + 1}`, oninput() { opts[i] = this.value; } }),
      opts.length > 2 ? el('button.x', { type: 'button', 'aria-label': `Remove ${i + 1}`, onclick() { opts.splice(i, 1); if (correct > i || correct >= opts.length) correct = Math.max(0, correct - 1); drawAnswers(); } }, '×') : el('span'))));
    if (opts.length < 6) answers.append(el('button.plain', { type: 'button', onclick() { opts.push(''); drawAnswers(); [...answers.querySelectorAll('input')].at(-1).focus(); } }, 'Add another'));
  }
  function drawMedia() {
    mediaBox.replaceChildren();
    if (picking) return mediaBox.append(el('p.drop', {}, 'Preparing…'));
    if (media) {
      const show = (src) => {
        const n = media.kind === 'image' ? el('img.preview', { src, alt: 'Attached photo' }) : el('video.preview', { src, controls: true, playsInline: true, preload: 'metadata' });
        n.onerror = () => n.replaceWith(el('p.err', {}, media.kind === 'video' ? 'This video may not play on the big screen. Try sending it to yourself on WhatsApp and uploading that copy.' : 'This photo could not be shown.'));
        mediaBox.prepend(n);
      };
      if (file) show(URL.createObjectURL(file)); else mediaUrl(media).then(show, () => mediaBox.prepend(el('p.muted', {}, 'Preview unavailable.')));
      mediaBox.append(el('button.plain', { type: 'button', onclick() { media = file = null; drawMedia(); } }, `Remove ${media.kind === 'image' ? 'photo' : 'video'}`));
      return;
    }
    const input = el('input', { type: 'file', accept: 'image/*,video/*', hidden: true, onchange() { pick(this.files[0]); } });
    mediaBox.append(el('button.drop.plain', { type: 'button', onclick() { input.click(); },
      ondragover(e) { e.preventDefault(); this.classList.add('over'); }, ondragleave() { this.classList.remove('over'); }, ondrop(e) { e.preventDefault(); pick(e.dataTransfer.files[0]); } }, 'Add a photo or video (optional)'), input);
  }
  async function pick(f) {
    if (!f) return;
    err.textContent = '';
    const isVideo = f.type.startsWith('video/');
    if (!isVideo && !f.type.startsWith('image/')) { err.textContent = 'Choose a photo or a video.'; return; }
    if (isVideo && f.size > MAX_VIDEO) { err.textContent = `That video is ${Math.round(f.size / 1e6)} MB. The limit is 100 MB, so trim it first.`; return; }
    picking = true; drawMedia();
    try {
      file = isVideo ? f : await shrink(f);
      media = { id: uuid(), kind: isVideo ? 'video' : 'image', mime: isVideo ? f.type : 'image/jpeg', chunks: 1 };
    } catch (e) { file = media = null; err.textContent = e.message; }
    picking = false; drawMedia();
  }
  form.onpaste = (e) => { const f = [...(e.clipboardData?.files || [])][0]; if (f) { e.preventDefault(); pick(f); } };

  const field = (label, input, hint) => el('div.field', {}, el('label', { htmlFor: input.id }, label), input, hint && el('span.muted', {}, hint));
  const save = el('button.main', { type: 'submit' }, saveLabel);
  form.append(
    el('fieldset.seg', { 'aria-label': 'Question type' }, Object.entries(TYPE_NAMES).flatMap(([k, t]) => [
      el('input', { type: 'radio', name: 'type', id: 't-' + k, checked: type === k, onchange() { type = k; if (type === 'tf') correct = Math.min(correct, 1); drawAnswers(); } }), el('label', { htmlFor: 't-' + k }, t)])),
    field('Question', text), mediaBox, answers,
    field('The story behind it (optional)', story, 'Shown on the big screen after everyone has answered.'),
    field('Time to answer', secs), ...(askName ? [field('Your name', name)] : []), err,
    el('div.row', {}, save, onCancel && el('button.plain', { type: 'button', onclick: onCancel }, 'Cancel')));
  drawAnswers(); drawMedia();

  form.onsubmit = async (e) => {
    e.preventDefault();
    if (picking || save.disabled) return;
    const fail = (m) => { err.textContent = m; err.scrollIntoView({ block: 'nearest' }); };
    err.textContent = '';
    if (!text.value.trim()) return fail('Write the question first.');
    let options = [], right = correct;
    if (type !== 'tf') {
      const kept = opts.map((o, i) => ({ o: o.trim(), i })).filter((x) => x.o);
      if (kept.length < 2) return fail('Fill in at least two answers.');
      if (new Set(kept.map((x) => x.o.toLowerCase())).size < kept.length) return fail('Two answers are the same.');
      options = kept.map((x) => x.o);
      right = kept.findIndex((x) => x.i === correct);
      if (type === 'choice' && right < 0) return fail('The answer you ticked is empty.');
    }
    save.disabled = true;
    try {
      const out = { id: q?.id || uuid(), type, text: text.value.trim(), story: story.value.trim(), by: name.value.trim(), seconds: +secs.value, options, correct: right, media };
      if (file) out.file = { bytes: await (file.arrayBuffer?.() ?? new Response(file).arrayBuffer()) };
      await onSave(out);
    } catch (x) { fail(x.name === 'QuotaExceededError' ? 'This device is out of space. Use a shorter video.' : x.message || 'Could not save.'); }
    save.disabled = false;
  };
  return form;
}
