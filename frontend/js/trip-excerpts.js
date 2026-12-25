(() => {
    const menu = document.getElementById('tripExcerptMenu');
    const button = menu.querySelector('button');
    const message = menu.querySelector('[role="status"]');
    let excerpt = null;
    let timer;
    let saving = false;

    function dismiss() {
        clearTimeout(timer);
        menu.hidden = true;
        excerpt = null;
    }

    function showSelection() {
        if (saving) return;
        const selection = window.getSelection();
        if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return dismiss();
        const range = selection.getRangeAt(0);
        const start = range.startContainer;
        const source = (start.nodeType === Node.ELEMENT_NODE ? start : start.parentElement)?.closest('[data-trip-excerpt]');
        if (!source || !source.contains(range.endContainer) || !source.getClientRects().length) return dismiss();
        const text = selection.toString().trim();
        if (!text) return dismiss();

        const rect = range.getBoundingClientRect();
        if (rect.bottom < 0 || rect.top > window.innerHeight) return dismiss();
        excerpt = { addressId: Number(source.dataset.tripExcerpt), text };
        const modal = source.closest('.modal');
        const host = modal || document.body;
        if (menu.parentElement !== host) host.append(menu);
        menu.hidden = false;
        button.hidden = text.length > 4000;
        message.textContent = button.hidden ? 'Выделите до 4000 символов' : '';
        const left = rect.left + (rect.width - menu.offsetWidth) / 2;
        const top = rect.top - menu.offsetHeight - 10;
        menu.style.left = `${Math.max(8, Math.min(left, window.innerWidth - menu.offsetWidth - 8))}px`;
        menu.style.top = `${top >= 8 ? top : Math.min(rect.bottom + 10, window.innerHeight - menu.offsetHeight - 8)}px`;
    }

    document.addEventListener('selectionchange', () => {
        if (saving || (!menu.hidden && !excerpt)) return;
        clearTimeout(timer);
        timer = setTimeout(showSelection, 180);
    });
    document.addEventListener('pointerdown', event => {
        if (!menu.contains(event.target)) dismiss();
    }, true);
    document.addEventListener('pointerup', event => {
        if (event.pointerType === 'mouse' && !menu.contains(event.target)) {
            clearTimeout(timer);
            showSelection();
        }
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') dismiss();
    });
    document.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismiss);
    document.getElementById('choiceModal').addEventListener('hide.bs.modal', dismiss);
    button.addEventListener('pointerdown', event => event.preventDefault());
    button.addEventListener('click', async () => {
        if (!excerpt || saving) return;
        saving = true;
        button.hidden = true;
        message.textContent = 'Добавляем…';
        try {
            await window.investigationBoard.addExcerpt(excerpt.addressId, excerpt.text);
            if (excerpt) window.getSelection().removeAllRanges();
            message.textContent = 'Стикер добавлен на доску';
        } catch (error) {
            message.textContent = error.message;
        } finally {
            saving = false;
            excerpt = null;
            if (!menu.hidden) timer = setTimeout(dismiss, 3000);
        }
    });
})();
