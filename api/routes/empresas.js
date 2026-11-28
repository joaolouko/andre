const express = require('express');
const Empresa = require('../models/Empresa');
const Espaco = require('../models/Espaco');
const Usuario = require('../models/Usuario');
const nextId = require('../utils/nextId');
const asyncHandler = require('../utils/asyncHandler');
const { parseId } = require('../utils/ids');
const { value } = require('../utils/canonicalize');
const { cnpjKey, ensureNoDuplicate } = require('../utils/uniqueKeys');
const { nameFilter, businessDateFilter } = require('../utils/searchFilters');
const router = express.Router();

async function checkCompanyDuplicates(cnpj, currentMongoId) {
    const key = cnpjKey(cnpj);
    if (key)
        await ensureNoDuplicate(
            Empresa,
            { _cnpj_key: key },
            currentMongoId,
            'Este CNPJ já está cadastrado em outra empresa.'
        );
    return key;
}

const NAME_FIELDS = ['corporate_name', 'trade_name'];

router.get(
    '/',
    asyncHandler(async (req, res) => {
        const query = {};
        const name = req.query.name ?? req.query.nome;
        if (name !== undefined) Object.assign(query, nameFilter(name, ...NAME_FIELDS) || {});
        const date = req.query.date ?? req.query.data;
        if (date !== undefined) {
            const filter = businessDateFilter(date, 'created_at');
            if (!filter) return res.status(400).json({ mensagem: 'Data inválida' });
            Object.assign(query, filter);
        }
        return res.json(await Empresa.find(query).sort({ id: 1 }));
    })
);
router.get(
    '/nome/:nome',
    asyncHandler(async (req, res) => {
        const filter = nameFilter(req.params.nome, ...NAME_FIELDS);
        if (!filter) return res.status(400).json({ mensagem: 'Nome inválido' });
        return res.json(await Empresa.find(filter).sort({ corporate_name: 1 }));
    })
);
router.get(
    '/data/:data',
    asyncHandler(async (req, res) => {
        const filter = businessDateFilter(req.params.data, 'created_at');
        if (!filter) return res.status(400).json({ mensagem: 'Data inválida' });
        return res.json(await Empresa.find(filter).sort({ created_at: 1 }));
    })
);
router.get(
    '/:id',
    asyncHandler(async (req, res) => {
        const id = parseId(req.params.id);
        if (id === null) return res.status(400).json({ mensagem: 'ID inválido' });
        const empresa = await Empresa.findOne({ id });
        if (!empresa) return res.status(404).json({ mensagem: 'Empresa não encontrada' });
        return res.json(empresa);
    })
);
router.post(
    '/',
    asyncHandler(async (req, res) => {
        const corporate = value(req.body, 'corporate_name', 'corporateName', 'nome');
        const cnpj = value(req.body, 'cnpj');
        const key = await checkCompanyDuplicates(cnpj);
        const empresa = await Empresa.create({
            id: await nextId('empresas'),
            corporate_name: corporate,
            trade_name: value(req.body, 'trade_name', 'tradeName') || corporate,
            cnpj,
            _cnpj_key: key,
            phone: value(req.body, 'phone', 'telefone'),
            email: value(req.body, 'email') ?? null
        });
        return res.status(201).json(empresa);
    })
);

const updateHandler = asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    if (id === null) return res.status(400).json({ mensagem: 'ID inválido' });
    const current = await Empresa.findOne({ id });
    if (!current) return res.status(404).json({ mensagem: 'Empresa não encontrada' });
    const update = {};
    if (['corporate_name', 'corporateName', 'nome'].some((k) => req.body[k] !== undefined))
        update.corporate_name = value(req.body, 'corporate_name', 'corporateName', 'nome');
    if (['trade_name', 'tradeName'].some((k) => req.body[k] !== undefined))
        update.trade_name = value(req.body, 'trade_name', 'tradeName');
    else if (req.body.nome !== undefined && req.body.corporate_name === undefined) update.trade_name = req.body.nome;
    for (const [target, keys] of Object.entries({ cnpj: ['cnpj'], phone: ['phone', 'telefone'], email: ['email'] })) {
        if (keys.some((k) => req.body[k] !== undefined)) update[target] = value(req.body, ...keys);
    }
    const key = await checkCompanyDuplicates(update.cnpj === undefined ? current.cnpj : update.cnpj, current._id);
    update._cnpj_key = key;
    const empresa = await Empresa.findByIdAndUpdate(current._id, update, { new: true, runValidators: true });
    return res.json(empresa);
});
router.put('/:id', updateHandler);
router.patch('/:id', updateHandler);
router.delete(
    '/:id',
    asyncHandler(async (req, res) => {
        const id = parseId(req.params.id);
        if (id === null) return res.status(400).json({ mensagem: 'ID inválido' });
        const empresa = await Empresa.findOne({ id });
        if (!empresa) return res.status(404).json({ mensagem: 'Empresa não encontrada' });
        const [espacos, usuarios] = await Promise.all([
            Espaco.countDocuments({ company_id: id }),
            Usuario.countDocuments({ company_id: id })
        ]);
        if (espacos || usuarios) {
            return res.status(409).json({
                mensagem: `Esta empresa possui ${espacos} espaço(s) e ${usuarios} usuário(s) vinculados e não pode ser excluída.`
            });
        }
        await Empresa.findByIdAndDelete(empresa._id);
        return res.json({ mensagem: 'Empresa removida com sucesso' });
    })
);
module.exports = router;
