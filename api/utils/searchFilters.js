const { getBusinessDayBounds } = require('./reservationAvailability');

function escapeRegex(text) {
    return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Busca parcial por nome, sem diferenciar maiúsculas/minúsculas, em um ou mais campos.
function nameFilter(text, ...fields) {
    const term = String(text ?? '').trim();
    if (!term) return null;
    const regex = new RegExp(escapeRegex(term), 'i');
    return fields.length === 1 ? { [fields[0]]: regex } : { $or: fields.map((field) => ({ [field]: regex })) };
}

// Intervalo [00:00, 24:00) de uma data AAAA-MM-DD no fuso de negócio (BUSINESS_TIMEZONE).
function businessDateFilter(dateKey, field) {
    if (typeof dateKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
    const check = new Date(`${dateKey}T12:00:00Z`);
    if (Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== dateKey) return null;
    const bounds = getBusinessDayBounds(dateKey);
    if (!bounds) return null;
    return { [field]: { $gte: bounds.start, $lt: bounds.end } };
}

module.exports = { escapeRegex, nameFilter, businessDateFilter };
