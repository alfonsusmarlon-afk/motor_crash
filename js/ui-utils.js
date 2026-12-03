export function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function formatTime(ts) {
  if (!ts) return '-';
  return new Date(ts).toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function statusChipClass(status) {
  return `chip-${String(status || 'BARU').replace(/\s+/g, '-')}`;
}

export function setupClosedByAnyFallback() {
  if ('closedBy' in HTMLDialogElement.prototype) return;
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = outside(e, dialog);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e, dialog)) {
        dialog.close();
      }
    });
  }
}

export async function copyTextWithFeedback(text, btn, defaultLabel) {
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = 'Tersalin!';
    window.setTimeout(() => {
      btn.textContent = defaultLabel;
    }, 1500);
  } catch {
    btn.textContent = 'Gagal menyalin';
  }
}

export function buildSharedPageUrl(targetFilename, firebaseUrl, authToken = '') {
  const url = new URL(targetFilename, window.location.href);
  if (firebaseUrl && firebaseUrl.trim().startsWith('http')) {
    url.searchParams.set('fb', firebaseUrl.trim());
  }
  if (authToken && authToken.trim()) {
    url.searchParams.set('token', authToken.trim());
  }
  return url.toString();
}
