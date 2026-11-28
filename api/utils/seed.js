const path = require('path');
const Counter = require('../models/Counter');
const Usuario = require('../models/Usuario');
const Empresa = require('../models/Empresa');
const Espaco = require('../models/Espaco');
const Disponibilidade = require('../models/Disponibilidade');
const Reserva = require('../models/Reserva');
const convert = require('./canonicalize');
const { emailKey } = require('./uniqueKeys');

const DATA_DIR = path.join(__dirname, '..', 'data');
const SEED_ACTOR_ID = 1; // usuário ADMIN de demonstração, registrado como autor do histórico inicial

const collections = [
    { name: 'empresas', Model: Empresa, convert: convert.company },
    { name: 'usuarios', Model: Usuario, convert: (row) => convert.user(row, { requirePassword: true }) },
    { name: 'espacos', Model: Espaco, convert: convert.space, refs: [[Empresa, 'company_id']] },
    {
        name: 'disponibilidades',
        Model: Disponibilidade,
        convert: convert.availability,
        refs: [[Espaco, 'space_id']]
    },
    {
        name: 'reservas',
        Model: Reserva,
        convert: (row) => withInitialHistory(row, convert.reservation(row)),
        refs: [
            [Usuario, 'user_id'],
            [Espaco, 'space_id']
        ]
    }
];

function loadRows(name) {
    const filename = path.join(DATA_DIR, `${name}.json`);
    delete require.cache[require.resolve(filename)];
    const rows = require(filename);
    if (!Array.isArray(rows)) throw new Error(`${filename} deve conter uma lista JSON`);
    return rows;
}

function withInitialHistory(source, reservation) {
    if (Array.isArray(source.history) && source.history.length) return { ...reservation, history: source.history };
    const requestedAt = reservation.created_at || new Date();
    const history = [
        {
            action: 'REQUESTED',
            from_status: null,
            to_status: 'PENDING',
            changed_by: SEED_ACTOR_ID,
            changed_at: requestedAt,
            note: 'Dados de demonstração'
        }
    ];
    if (reservation.status !== 'PENDING') {
        history.push({
            action: reservation.status,
            from_status: 'PENDING',
            to_status: reservation.status,
            changed_by: SEED_ACTOR_ID,
            changed_at: requestedAt,
            note: reservation.rejection_reason || null
        });
    }
    return { ...reservation, history };
}

async function syncCounter(name, Model) {
    const [last] = await Model.find().sort({ id: -1 }).limit(1).select('id').lean();
    if (last) await Counter.updateOne({ name }, { $max: { sequence: last.id } }, { upsert: true });
}

async function missingReference(refs, row) {
    for (const [RefModel, field] of refs) {
        if (row[field] != null && !(await RefModel.exists({ id: row[field] }))) return `${field}=${row[field]}`;
    }
    return null;
}

/**
 * Popula o MongoDB com os dados de demonstração de `data/*.json` sem apagar nada.
 *
 * - `onlyEmpty: true` (padrão na inicialização da API): usuários de demonstração ausentes são sempre
 *   criados (comparando pelo e-mail); as demais coleções só recebem dados se estiverem vazias, para
 *   não reaparecerem registros que você excluiu de propósito.
 * - `onlyEmpty: false` (npm run import-json): insere todo registro cujo `id` ainda não exista.
 *
 * Registros que conflitam com dados únicos já existentes ou apontam para referências ausentes são
 * ignorados com aviso, sem interromper o processo.
 */
async function seedDatabase({ onlyEmpty = true, logger = console } = {}) {
    const summary = {};
    for (const { name, Model, convert: convertRow, refs = [] } of collections) {
        const isUsers = name === 'usuarios';
        if (onlyEmpty && !isUsers && (await Model.estimatedDocumentCount()) > 0) {
            summary[name] = 'já possui dados';
            continue;
        }
        let created = 0;
        for (const source of loadRows(name)) {
            const row = await convertRow(source);
            if (isUsers && (await Usuario.exists({ _email_key: emailKey(row.email) }))) continue;
            if (await Model.exists({ id: row.id })) {
                if (!isUsers) continue;
                // O id do usuário de demonstração já está em uso por outra pessoa: usa o próximo livre.
                await syncCounter(name, Model);
                row.id = (
                    await Counter.findOneAndUpdate({ name }, { $inc: { sequence: 1 } }, { new: true, upsert: true })
                ).sequence;
            }
            const missing = await missingReference(refs, row);
            if (missing) {
                logger.warn(`Seed ${name} id=${row.id} ignorado: referência ${missing} não encontrada.`);
                continue;
            }
            try {
                await Model.create(row);
                created += 1;
            } catch (error) {
                if (error.code !== 11000) throw error;
                logger.warn(`Seed ${name} id=${row.id} ignorado: conflita com um registro já existente.`);
            }
        }
        await syncCounter(name, Model);
        summary[name] = `${created} criado(s)`;
    }
    logger.log(
        `Dados de demonstração: ${Object.entries(summary)
            .map(([name, result]) => `${name} ${result}`)
            .join('; ')}`
    );
    return summary;
}

module.exports = { seedDatabase };
