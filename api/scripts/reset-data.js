// DESTRUTIVO: apaga os documentos das coleções listadas e reimporta os JSONs de data/.
// Execute somente após backup e autorização explícita. Este script não é executado por testes.
const mongoose = require('mongoose');
const { connectDatabase } = require('../config/database');
const Counter = require('../models/Counter');
const Usuario = require('../models/Usuario');
const Empresa = require('../models/Empresa');
const Espaco = require('../models/Espaco');
const Disponibilidade = require('../models/Disponibilidade');
const Reserva = require('../models/Reserva');
const Bloqueio = require('../models/Bloqueio');
const { seedDatabase } = require('../utils/seed');

async function main() {
    await connectDatabase();
    console.warn('ATENÇÃO: reset-data é destrutivo e apagará os documentos das coleções de negócio.');
    for (const Model of [Reserva, Bloqueio, Disponibilidade, Espaco, Usuario, Empresa, Counter]) {
        await Model.deleteMany({});
    }
    await seedDatabase({ onlyEmpty: false });
}

main()
    .catch((error) => {
        console.error('Falha ao resetar os dados:', error.message);
        process.exitCode = 1;
    })
    .finally(async () => {
        await mongoose.disconnect();
    });
