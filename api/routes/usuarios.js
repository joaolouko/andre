const express = require('express');
const bcrypt = require('bcryptjs');
const Usuario = require('../models/Usuario');
const Empresa = require('../models/Empresa');
const Reserva = require('../models/Reserva');
const nextId = require('../utils/nextId');
const asyncHandler = require('../utils/asyncHandler');
const { parseId, parsePositiveInteger } = require('../utils/ids');
const { value } = require('../utils/canonicalize');
const { emailKey, identityKey, ensureNoDuplicate } = require('../utils/uniqueKeys');
const { nameFilter, businessDateFilter } = require('../utils/searchFilters');
const router = express.Router();
const dto = (doc) => doc.toJSON();

async function validateCompany(companyId, res) {
    if (companyId === null || companyId === undefined) return true;
    const id = parsePositiveInteger(companyId);
    if (id === null) {
        res.status(400).json({ mensagem: 'company_id inválido' });
        return false;
    }
    if (!(await Empresa.findOne({ id }))) {
        res.status(404).json({ mensagem: 'Empresa não encontrada' });
        return false;
    }
    return id;
}

async function checkUserDuplicates({ email, cpfCnpj }, currentMongoId) {
    const normalizedEmail = emailKey(email);
    const normalizedIdentity = identityKey(cpfCnpj);
    if (normalizedEmail) {
        await ensureNoDuplicate(
            Usuario,
            { _email_key: normalizedEmail },
            currentMongoId,
            'Este e-mail já está cadastrado em outro usuário.'
        );
    }
    if (normalizedIdentity) {
        await ensureNoDuplicate(
            Usuario,
            { _cpf_cnpj_key: normalizedIdentity },
            currentMongoId,
            'Este CPF/CNPJ já está cadastrado em outro usuário.'
        );
    }
    return { normalizedEmail, normalizedIdentity };
}

router.get(
    '/',
    asyncHandler(async (req, res) => {
        const query = {};
        const name = req.query.name ?? req.query.nome;
        if (name !== undefined) Object.assign(query, nameFilter(name, 'name') || {});
        const date = req.query.date ?? req.query.data;
        if (date !== undefined) {
            const filter = businessDateFilter(date, 'created_at');
            if (!filter) return res.status(400).json({ mensagem: 'Data inválida' });
            Object.assign(query, filter);
        }
        return res.json((await Usuario.find(query).sort({ id: 1 })).map(dto));
    })
);
router.get(
    '/nome/:nome',
    asyncHandler(async (req, res) => {
        const filter = nameFilter(req.params.nome, 'name');
        if (!filter) return res.status(400).json({ mensagem: 'Nome inválido' });
        return res.json((await Usuario.find(filter).sort({ name: 1 })).map(dto));
    })
);
router.get(
    '/data/:data',
    asyncHandler(async (req, res) => {
        const filter = businessDateFilter(req.params.data, 'created_at');
        if (!filter) return res.status(400).json({ mensagem: 'Data inválida' });
        return res.json((await Usuario.find(filter).sort({ created_at: 1 })).map(dto));
    })
);
router.get(
    '/:id',
    asyncHandler(async (req, res) => {
        const id = parseId(req.params.id);
        if (id === null) return res.status(400).json({ mensagem: 'ID inválido' });
        const user = await Usuario.findOne({ id });
        if (!user) return res.status(404).json({ mensagem: 'Usuário não encontrado' });
        return res.json(dto(user));
    })
);
router.post(
    '/',
    asyncHandler(async (req, res) => {
        const companyValue = value(req.body, 'company_id', 'empresaId') ?? null;
        const companyId = await validateCompany(companyValue, res);
        if (companyId === false) return;
        const email = value(req.body, 'email');
        const cpfCnpj = value(req.body, 'cpf_cnpj', 'cpfCnpj') ?? null;
        const { normalizedEmail, normalizedIdentity } = await checkUserDuplicates({ email, cpfCnpj });
        const password = value(req.body, 'password', 'senha');
        if (typeof password !== 'string' || !password)
            return res.status(400).json({ mensagem: 'password é obrigatório' });
        const user = await Usuario.create({
            id: await nextId('usuarios'),
            name: value(req.body, 'name', 'nome'),
            email,
            _email_key: normalizedEmail,
            _cpf_cnpj_key: normalizedIdentity,
            password_hash: await bcrypt.hash(password, 12),
            role: value(req.body, 'role') || 'CLIENT',
            cpf_cnpj: cpfCnpj,
            company_id: companyId,
            phone: value(req.body, 'phone', 'telefone') ?? null
        });
        return res.status(201).json(dto(user));
    })
);

const updateUsuarioHandler = asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    if (id === null) return res.status(400).json({ mensagem: 'ID inválido' });
    const atual = await Usuario.findOne({ id });
    if (!atual) return res.status(404).json({ mensagem: 'Usuário não encontrado' });
    const update = {};
    const fields = {
        name: ['name', 'nome'],
        email: ['email'],
        role: ['role'],
        cpf_cnpj: ['cpf_cnpj', 'cpfCnpj'],
        phone: ['phone', 'telefone']
    };
    for (const [target, keys] of Object.entries(fields))
        if (keys.some((key) => req.body[key] !== undefined)) update[target] = value(req.body, ...keys);
    if (['company_id', 'empresaId'].some((k) => req.body[k] !== undefined)) {
        const companyId = await validateCompany(value(req.body, 'company_id', 'empresaId'), res);
        if (companyId === false) return;
        update.company_id = companyId;
    }
    const password = value(req.body, 'password', 'senha');
    if (password !== undefined && password !== '') update.password_hash = await bcrypt.hash(String(password), 12);

    const email = update.email === undefined ? atual.email : update.email;
    const cpfCnpj = update.cpf_cnpj === undefined ? atual.cpf_cnpj : update.cpf_cnpj;
    const { normalizedEmail, normalizedIdentity } = await checkUserDuplicates({ email, cpfCnpj }, atual._id);
    update._email_key = normalizedEmail;
    update._cpf_cnpj_key = normalizedIdentity;

    const user = await Usuario.findByIdAndUpdate(atual._id, update, { new: true, runValidators: true });
    return res.json(dto(user));
});
router.put('/:id', updateUsuarioHandler);
router.patch('/:id', updateUsuarioHandler);
router.delete(
    '/:id',
    asyncHandler(async (req, res) => {
        const id = parseId(req.params.id);
        if (id === null) return res.status(400).json({ mensagem: 'ID inválido' });
        const user = await Usuario.findOne({ id });
        if (!user) return res.status(404).json({ mensagem: 'Usuário não encontrado' });
        if (req.user?.id === id)
            return res.status(409).json({ mensagem: 'Não é possível excluir o próprio usuário autenticado.' });
        const reservas = await Reserva.countDocuments({ user_id: id });
        if (reservas)
            return res
                .status(409)
                .json({ mensagem: `Este usuário possui ${reservas} reserva(s) vinculada(s) e não pode ser excluído.` });
        await Usuario.findByIdAndDelete(user._id);
        return res.json({ mensagem: 'Usuário removido com sucesso' });
    })
);
module.exports = router;
