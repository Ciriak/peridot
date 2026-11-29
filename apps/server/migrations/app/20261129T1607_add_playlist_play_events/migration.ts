#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/a7c796c0832a90877b4c9847c71a985fdf1b382211015fa188fbb705f52d0963/contract';
import endContract from '../../snapshots/a7c796c0832a90877b4c9847c71a985fdf1b382211015fa188fbb705f52d0963/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/a9baeceeeaa3a1e81dd916241cc6e611b8ff32b7d2e2458752d7a463cd6c974a/contract';
import startContract from '../../snapshots/a9baeceeeaa3a1e81dd916241cc6e611b8ff32b7d2e2458752d7a463cd6c974a/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  col,
  fn,
  foreignKey,
  primaryKey,
  sql,
} from '@prisma/orm-sqlite/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        table: 'PlaylistPlayEvent',
        columns: [
          col('id', 'TEXT', { notNull: true, codecRef: { codecId: 'sqlite/text@1' } }),
          col('playedAt', 'TEXT', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'sqlite/datetime@1' },
          }),
          col('playlistId', 'TEXT', { notNull: true, codecRef: { codecId: 'sqlite/text@1' } }),
          col('userId', 'TEXT', { notNull: true, codecRef: { codecId: 'sqlite/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          foreignKey(['userId'], 'User', ['id'], { onDelete: 'cascade' }),
          foreignKey(['playlistId'], 'Playlist', ['id'], { onDelete: 'cascade' }),
        ],
      }),
      this.createIndex({
        table: 'PlaylistPlayEvent',
        index: 'PlaylistPlayEvent_playlistId_idx_470a517f',
        columns: ['playlistId'],
      }),
      this.createIndex({
        table: 'PlaylistPlayEvent',
        index: 'PlaylistPlayEvent_userId_idx_a489d58a',
        columns: ['userId'],
      }),
      this.createIndex({
        table: 'PlaylistPlayEvent',
        index: 'PlaylistPlayEvent_userId_playedAt_idx_b8af8d99',
        columns: ['userId', 'playedAt'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
