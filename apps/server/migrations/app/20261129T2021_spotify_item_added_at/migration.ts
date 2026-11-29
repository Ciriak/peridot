#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/1404557946524ce1acd59774b354c1b6bca35ad599a7a4faca13fac90f07920e/contract';
import startContract from '../../snapshots/1404557946524ce1acd59774b354c1b6bca35ad599a7a4faca13fac90f07920e/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/8c5ec76d1c36ae23b8d856b041dcad1275e5aae668114bde15970541634d7b9e/contract';
import endContract from '../../snapshots/8c5ec76d1c36ae23b8d856b041dcad1275e5aae668114bde15970541634d7b9e/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'PlaylistItem',
        column: col('addedAt', 'timestamptz(3)', {
          codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
