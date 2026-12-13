'use strict';

async function rotateStoredSecrets(db, vault, currentKeyId, batchSize = 100) {
  let rotated = 0;
  let records;
  do {
    records = await db.secret.findMany({
      where: { keyId: { not: currentKeyId } },
      orderBy: { id: 'asc' },
      take: batchSize,
    });

    for (const record of records) {
      const encrypted = vault.reencrypt(record);
      await db.secret.update({
        where: { id: record.id },
        data: encrypted,
      });
      rotated++;
    }
  } while (records.length > 0);
  return rotated;
}

module.exports = { rotateStoredSecrets };
