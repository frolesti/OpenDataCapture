/* eslint-disable perfectionist/sort-classes */

import { CurrentUser, ParseSchemaPipe, RouteAccess, ValidObjectIdPipe } from '@douglasneuroinformatics/libnest';
import type { AppAbility } from '@douglasneuroinformatics/libnest';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  StreamableFile
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { InstrumentKind } from '@opendatacapture/runtime-core';
import type { User } from '@prisma/client';
import { z } from 'zod/v4';

import { CreateInstrumentRecordDto } from './dto/create-instrument-record.dto';
import { ReserveOrionPatientCodeDto } from './dto/reserve-orion-patient-code.dto';
import { UpdateInstrumentRecordDto } from './dto/update-instrument-record.dto';
import { UploadInstrumentRecordsDto } from './dto/upload-instrument-record.dto';
import { InstrumentRecordPdfService } from './instrument-record-pdf.service';
import { InstrumentRecordsService } from './instrument-records.service';

@ApiTags('Instrument Records')
@Controller('instrument-records')
export class InstrumentRecordsController {
  constructor(
    private readonly instrumentRecordsService: InstrumentRecordsService,
    private readonly instrumentRecordPdfService: InstrumentRecordPdfService
  ) {}

  @ApiOperation({ summary: 'Download completed OMEGA, ORION or THERA patient CRFs' })
  @Get(':id/pdf')
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @RouteAccess({ action: 'read', subject: 'InstrumentRecord' })
  async downloadPatientPdf(@Param('id', ValidObjectIdPipe) id: string, @CurrentUser('ability') ability: AppAbility) {
    const { bytes, filename } = await this.instrumentRecordPdfService.downloadPatient(id, ability);
    return new StreamableFile(Buffer.from(bytes), {
      disposition: `attachment; filename="${filename}"`,
      type: 'application/pdf'
    });
  }

  @ApiOperation({ summary: 'Create Instrument Record' })
  @Post()
  @RouteAccess({ action: 'create', subject: 'InstrumentRecord' })
  create(
    @Body() data: CreateInstrumentRecordDto,
    @CurrentUser('ability') ability: AppAbility,
    @CurrentUser() user: User
  ) {
    return this.instrumentRecordsService.create(data, { ability, user });
  }

  @ApiOperation({ summary: 'Reserve ORION Patient Code' })
  @Post('orion-patient-code')
  @RouteAccess({ action: 'create', subject: 'InstrumentRecord' })
  reserveOrionPatientCode(@Body() data: ReserveOrionPatientCodeDto, @CurrentUser() user: User) {
    return this.instrumentRecordsService.reserveOrionPatientCode({ groupId: data.groupId, user });
  }

  @ApiOperation({ summary: 'Preview THERA Patient Code' })
  @Post('thera-patient-code')
  @RouteAccess({ action: 'create', subject: 'InstrumentRecord' })
  reserveTheraPatientCode(@Body() data: ReserveOrionPatientCodeDto, @CurrentUser() user: User) {
    return this.instrumentRecordsService.reserveTheraPatientCode({ groupId: data.groupId, user });
  }

  @ApiOperation({ summary: 'Upload Multiple Instrument Records' })
  @Post('upload')
  @RouteAccess({ action: 'create', subject: 'InstrumentRecord' })
  upload(
    @Body() data: UploadInstrumentRecordsDto,
    @CurrentUser('ability') ability: AppAbility,
    @CurrentUser() user: User
  ) {
    return this.instrumentRecordsService.upload(data, { ability, user });
  }

  @ApiOperation({ summary: 'Get Records for Instrument ' })
  @Get()
  @RouteAccess({ action: 'read', subject: 'InstrumentRecord' })
  find(
    @CurrentUser('ability') ability: AppAbility,
    @CurrentUser() user: User,
    @Query('kind') kind?: InstrumentKind,
    @Query(
      'minDate',
      new ParseSchemaPipe({
        isOptional: true,
        schema: z.coerce.date()
      })
    )
    minDate?: Date,
    @Query('groupId') groupId?: string,
    @Query('instrumentId') instrumentId?: string,
    @Query('instrumentName') instrumentName?: string,
    @Query('subjectId') subjectId?: string
  ) {
    return this.instrumentRecordsService.find(
      { groupId, instrumentId, instrumentName, kind, minDate, subjectId },
      { ability, user }
    );
  }

  @ApiOperation({ summary: 'Delete Record' })
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RouteAccess({ action: 'delete', subject: 'InstrumentRecord' })
  async deleteById(
    @Param('id', ValidObjectIdPipe) id: string,
    @CurrentUser('ability') ability: AppAbility,
    @CurrentUser() user: User
  ) {
    await this.instrumentRecordsService.deleteById(id, { ability, user });
  }

  @ApiOperation({ summary: 'Delete all visits for one study patient' })
  @Delete(':id/visits')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RouteAccess({ action: 'delete', subject: 'InstrumentRecord' })
  async deletePatientVisits(
    @Param('id', ValidObjectIdPipe) id: string,
    @CurrentUser('ability') ability: AppAbility,
    @CurrentUser() user: User
  ) {
    await this.instrumentRecordsService.deletePatientVisits(id, { ability, user });
  }

  @ApiOperation({ summary: 'Export Records' })
  @Get('export')
  @RouteAccess({ action: 'read', subject: 'InstrumentRecord' })
  exportRecords(
    @CurrentUser('ability') ability: AppAbility,
    @CurrentUser() user: User,
    @Query('groupId') groupId?: string
  ) {
    return this.instrumentRecordsService.exportRecords({ groupId }, { ability, user });
  }

  @ApiOperation({ description: 'Compute a Linear Model', summary: 'Linear Model' })
  @Get('linear-model')
  @RouteAccess({ action: 'read', subject: 'InstrumentRecord' })
  linearModel(
    @CurrentUser('ability') ability: AppAbility,
    @CurrentUser() user: User,
    @Query('instrumentId') instrumentId: string,
    @Query('groupId') groupId?: string
  ): Promise<{ [key: string]: { intercept: number; slope: number; stdErr: number } }> {
    return this.instrumentRecordsService.linearModel({ groupId, instrumentId }, { ability, user });
  }

  @ApiOperation({ summary: 'Update Instrument Record' })
  @Patch(':id')
  @RouteAccess({ action: 'update', subject: 'InstrumentRecord' })
  updateById(
    @Param('id', ValidObjectIdPipe) id: string,
    @Body() { data }: UpdateInstrumentRecordDto,
    @CurrentUser('ability') ability: AppAbility,
    @CurrentUser() user: User
  ) {
    return this.instrumentRecordsService.updateById(id, data, { ability, user });
  }
}
