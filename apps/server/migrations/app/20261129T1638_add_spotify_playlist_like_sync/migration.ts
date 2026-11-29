#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/6b6846ba0ce1b0ef6e0d5465e22d6a7f679b7ff7a83e07462ed9171ff661629b/contract';
import endContract from '../../snapshots/6b6846ba0ce1b0ef6e0d5465e22d6a7f679b7ff7a83e07462ed9171ff661629b/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/a7c796c0832a90877b4c9847c71a985fdf1b382211015fa188fbb705f52d0963/contract';
import startContract from '../../snapshots/a7c796c0832a90877b4c9847c71a985fdf1b382211015fa188fbb705f52d0963/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-sqlite/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        table: 'PlaylistLink',
        column: {
          name: 'syncWithLikes',
          typeSql: 'INTEGER',
          default: { kind: 'literal', value: '0' },
          codecRef: { codecId: 'sqlite/integer@1' },
          nullable: false,
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
