import { forwardRef, Module } from '@nestjs/common';

import { AuditLogModule } from '@/audit-log/audit-log.module';
import { GroupsModule } from '@/groups/groups.module';
import { InstrumentsModule } from '@/instruments/instruments.module';
import { OrionCodesModule } from '@/orion-codes/orion-codes.module';
import { OrionFollowupModule } from '@/orion-followup/orion-followup.module';
import { SessionsModule } from '@/sessions/sessions.module';
import { SubjectsModule } from '@/subjects/subjects.module';
import { UsersModule } from '@/users/users.module';

import { InstrumentMeasuresService } from './instrument-measures.service';
import { InstrumentRecordPdfService } from './instrument-record-pdf.service';
import { InstrumentRecordsController } from './instrument-records.controller';
import { InstrumentRecordsService } from './instrument-records.service';
import { TheraRemindersService } from './thera-reminders.service';

@Module({
  controllers: [InstrumentRecordsController],
  exports: [InstrumentRecordsService],
  imports: [
    AuditLogModule,
    GroupsModule,
    OrionCodesModule,
    InstrumentsModule,
    forwardRef(() => OrionFollowupModule),
    SessionsModule,
    SubjectsModule,
    UsersModule
  ],
  providers: [InstrumentMeasuresService, InstrumentRecordPdfService, InstrumentRecordsService, TheraRemindersService]
})
export class InstrumentRecordsModule {}
