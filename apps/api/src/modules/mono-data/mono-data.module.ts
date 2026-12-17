import { Module } from "@nestjs/common";
import { MonoSyncService } from "./mono-sync.service";

// Persistent Mono data. MONO_CLIENT comes from the global MonoModule and DB from
// the global DbModule, so this needs no imports of its own.
//
// Every Mono pull costs credits, so nothing here runs on a timer: bank data is
// pulled once when the customer links their account, and after that only when
// staff press "Refresh bank data" on Customer 360. (The scheduled sweep and its
// /v1/mono/sync-cron endpoint were removed on purpose — don't bring them back
// without a cost decision.)
@Module({
  providers: [MonoSyncService],
  exports: [MonoSyncService],
})
export class MonoDataModule {}
