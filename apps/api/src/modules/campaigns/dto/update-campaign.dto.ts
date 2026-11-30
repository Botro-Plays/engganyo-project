import { IsString, IsOptional, IsEnum, MaxLength, IsInt, Min, Max, IsUrl, IsBoolean, IsArray } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { CampaignStatus, TaskType } from '@prisma/client';

const ALLOWED_STATUS_TRANSITIONS: CampaignStatus[] = [
  CampaignStatus.ACTIVE,
  CampaignStatus.PAUSED,
];

export class UpdateCampaignDto {
  @ApiPropertyOptional({ example: 'Updated campaign title' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  title?: string;

  @ApiPropertyOptional({ example: 'Updated description.' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ example: 'Take a screenshot of your subscription.' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  proofInstructions?: string;

  // Task type edits follow the same accepted-terms rule as proof
  // instructions: once a worker holds a live reservation the task they
  // committed to cannot change underneath them. The service rejects a
  // change while completed + pending slots are nonzero.
  @ApiPropertyOptional({ enum: TaskType, example: TaskType.YOUTUBE_SUBSCRIBE })
  @IsOptional()
  @IsEnum(TaskType)
  taskType?: TaskType;

  // The target link stays locked because workers committed to it; only
  // audience targeting may shift for future claims.
  @ApiPropertyOptional({ example: ['PH', 'ID'], type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  targetCountries?: string[];

  @ApiPropertyOptional({ enum: ALLOWED_STATUS_TRANSITIONS })
  @IsOptional()
  @IsEnum(ALLOWED_STATUS_TRANSITIONS)
  status?: CampaignStatus;

  // Financial edits: the pool is wallet-funded, so changing these settles
  // the difference against the owner wallet inside the update transaction.
  // totalSlots can never drop below completed + pending reservations, and
  // the target link stays locked because workers committed to it.
  @ApiPropertyOptional({ example: 120 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10000)
  totalSlots?: number;

  @ApiPropertyOptional({ example: 60 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(10)
  @Max(10000)
  creditPerTask?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requiresProof?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  autoVerify?: boolean;
}
