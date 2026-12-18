const AddressBook = require('../models/addressBook');
const XLSX = require('xlsx');

// Группы букв для «Частные лица» по референсу
const LETTER_TABS = ['А-Б', 'В-Г', 'Д-Й', 'К-Л', 'М-Н', 'О-П', 'Р-С', 'Т-Ф', 'Х-Я'];

async function readAddressBookEntries(category) {
  const entries = [];
  const limit = 5000;
  for (let offset = 0; ; offset += limit) {
    const page = category
      ? await AddressBook.getEntriesByCategory({ category, limit, offset })
      : await AddressBook.getAllEntries({ limit, offset });
    entries.push(...page.filter(entry => !isImportedHeader(entry)));
    if (page.length < limit) return entries;
  }
}

function normalizeCellText(v) {
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

// A spreadsheet heading is not a destination. Older imports may retain it.
function isImportedHeader(entry) {
  const district = normalizeCellText(entry.district).toLowerCase();
  const house = normalizeCellText(entry.house_number).toLowerCase();
  return district === 'район' && /(?:номер|дом|улица)/.test(house);
}

function letterGroupForName(name) {
  const raw = normalizeCellText(name);
  if (!raw) return null;

  let ch = raw[0].toUpperCase();
  if (ch === 'Ё') ch = 'Е';
  const alphabet = 'АБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ';
  const idx = alphabet.indexOf(ch);
  if (idx === -1) return null;

  const inRange = (from, to) => {
    const a = alphabet.indexOf(from);
    const b = alphabet.indexOf(to);
    if (a === -1 || b === -1) return false;
    return idx >= a && idx <= b;
  };

  if (inRange('А', 'Б')) return 'А-Б';
  if (inRange('В', 'Г')) return 'В-Г';
  if (inRange('Д', 'Й')) return 'Д-Й';
  if (inRange('К', 'Л')) return 'К-Л';
  if (inRange('М', 'Н')) return 'М-Н';
  if (inRange('О', 'П')) return 'О-П';
  if (inRange('Р', 'С')) return 'Р-С';
  if (inRange('Т', 'Ф')) return 'Т-Ф';
  if (inRange('Х', 'Я')) return 'Х-Я';
  return null;
}

function orderEnterpriseCategories(categories) {
  // Порядок ближе к референсу (если категории отсутствуют — пропускаем).
  const preferred = [
    'Муниципальные и государственные учреждения',
    'Почта',
    'Транспорт',
    'Торговля и услуги',
    'Финансовые учреждения',
    'Медицина',
    'Промышленные и коммунальные объекты',
    'СМИ',
    'Экстренные службы',
    'Культура и отдых',
    'Места для ночлега',
    'Религиозные и мемориальные объекты',
    'Учебные заведения'
  ];

  const set = new Set(categories || []);
  const ordered = [];
  for (const p of preferred) if (set.has(p)) ordered.push(p);
  for (const c of categories || []) if (!ordered.includes(c) && c !== 'Частные лица') ordered.push(c);
  return ordered;
}

async function getAddressBookSections(req, res) {
  try {
    try {
      await AddressBook.ensureSeeded();
    } catch (seedErr) {
      console.error('addressBook ensureSeeded:', seedErr);
    }
    let categories = [];
    try {
      categories = await AddressBook.listCategories();
    } catch (listErr) {
      console.error('addressBook listCategories:', listErr);
    }

    const privateCategory = 'Частные лица';
    const enterpriseCategories = orderEnterpriseCategories(categories.filter((c) => c !== privateCategory));

    res.json({
      private_category: privateCategory,
      private_letter_groups: LETTER_TABS,
      enterprise_categories: enterpriseCategories
    });
  } catch (err) {
    console.error('getAddressBookSections error:', err);
    res.json({
      private_category: 'Частные лица',
      private_letter_groups: LETTER_TABS,
      enterprise_categories: []
    });
  }
}

async function getAddressBookEntries(req, res) {
  try {
    const { category, letter_group: letterGroup, q, limit, offset } = req.query || {};

    const hasQuery = !!q;
    if (!category && !hasQuery) return res.status(400).json({ error: 'category is required' });

    try {
      await AddressBook.ensureSeeded();
    } catch (seedErr) {
      console.error('addressBook ensureSeeded:', seedErr);
    }
    const lim = Math.max(1, Number(limit || 500));
    const off = Math.max(0, Number(offset || 0));

    let entries = [];
    try {
      if (hasQuery) {
        // Глобальный поиск по всей книге: игнорируем category/letter_group
        entries = await readAddressBookEntries();
      } else {
        // Буквенный фильтр и пагинация применяются после чтения всей категории.
        entries = await readAddressBookEntries(category);
      }
    } catch (listErr) {
      console.error('addressBook getEntriesByCategory:', listErr);
      return res.json({ entries: [], total: 0, category, letter_group: letterGroup || null });
    }

    if (!hasQuery && category === 'Частные лица' && letterGroup) {
      entries = entries.filter((e) => letterGroupForName(e.name) === letterGroup);
    }

    // Во всех категориях сортируем по имени (А–Я), затем район, дом, квартира
    entries = entries.slice().sort((a, b) => {
      const nameCmp = (a.name || '').localeCompare(b.name || '', 'ru');
      if (nameCmp !== 0) return nameCmp;
      const dist = (a.district || '').localeCompare(b.district || '', 'ru');
      if (dist !== 0) return dist;
      const house = String(a.house_number || '').localeCompare(String(b.house_number || ''), 'ru');
      if (house !== 0) return house;
      return String(a.apartment || '').localeCompare(String(b.apartment || ''), 'ru');
    });

    if (q) {
      const query = String(q).toLowerCase();
      entries = entries.filter((e) => {
        const hay = `${e.district} ${e.house_number} ${e.apartment || ''} ${e.name || ''} ${e.note || ''}`.toLowerCase();
        return hay.includes(query);
      });
    }

    // pagination (простая обрезка после фильтрации)
    const total = entries.length;
    entries = entries.slice(off, off + lim);

    res.json({ entries, total, category, letter_group: hasQuery ? null : (letterGroup || null) });
  } catch (err) {
    console.error('getAddressBookEntries error:', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  }
}

async function getAddressBookEntryById(req, res) {
  try {
    const { id } = req.params;
    if (!id) return res.status(400).json({ error: 'id is required' });
    const entry = await AddressBook.getEntryById(id);
    if (!entry || isImportedHeader(entry)) return res.status(404).json({ error: 'Not found' });
    res.json({ entry });
  } catch (err) {
    console.error('getAddressBookEntryById error:', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  }
}

async function exportAddressBook(req, res) {
  try {
    await AddressBook.ensureSeeded();
    const entries = await readAddressBookEntries();
    entries.sort((a, b) => {
      for (const field of ['district', 'house_number', 'apartment', 'name', 'category']) {
        const result = String(a[field] ?? '').localeCompare(String(b[field] ?? ''), 'ru', { numeric: true });
        if (result) return result;
      }
      return 0;
    });
    const fields = ['district', 'house_number', 'apartment', 'name', 'category', 'note'];
    const rows = [['Район', 'Номер дома', 'Квартира/Офис', 'Имя / название', 'Категория', 'Примечание'],
      ...entries.map(entry => fields.map(field => String(entry[field] ?? '')))];
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    sheet['!cols'] = [10, 14, 18, 48, 48, 64].map(wch => ({ wch }));
    sheet['!autofilter'] = { ref: sheet['!ref'] };
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, 'Адресная книга');
    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
    const date = new Date().toISOString().slice(0, 10);
    const filename = encodeURIComponent(`Адресная книга ${date}.xlsx`);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `attachment; filename="address-book-${date}.xlsx"; filename*=UTF-8''${filename}`);
    res.send(buffer);
  } catch (err) {
    console.error('exportAddressBook error:', err);
    res.status(500).json({ error: 'Не удалось скачать адресную книгу' });
  }
}

async function createAddressBookEntry(req, res) {
  try {
    const input = req.body || {};
    const created = await AddressBook.createEntry(input);
    res.status(201).json({ entry: created });
  } catch (err) {
    console.error('createAddressBookEntry error:', err);
    res.status(400).json({ error: err.message || 'Bad request' });
  }
}

async function updateAddressBookEntry(req, res) {
  try {
    const { id } = req.params;
    const input = req.body || {};
    const updated = await AddressBook.updateEntry(id, input);
    res.json({ entry: updated });
  } catch (err) {
    console.error('updateAddressBookEntry error:', err);
    res.status(400).json({ error: err.message || 'Bad request' });
  }
}

async function deleteAddressBookEntry(req, res) {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) {
      return res.status(400).json({ error: 'Некорректный ID записи' });
    }
    const deleted = await AddressBook.deleteEntry(id);
    if (!deleted.changes) return res.status(404).json({ error: 'Запись уже удалена или не найдена' });
    res.json({ deleted });
  } catch (err) {
    console.error('deleteAddressBookEntry error:', err);
    res.status(400).json({ error: err.message || 'Bad request' });
  }
}

module.exports = {
  getAddressBookSections,
  getAddressBookEntries,
  getAddressBookEntryById,
  exportAddressBook,
  createAddressBookEntry,
  updateAddressBookEntry,
  deleteAddressBookEntry
};

