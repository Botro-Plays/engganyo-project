import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const DIRECTORY_KINDS = [
  'bots',
  'users',
  'chats',
  'blocklist',
  'state',
  'announcements',
] as const;
export type DirectoryKind = (typeof DIRECTORY_KINDS)[number];

export class DirectorySyncDto {
  @IsIn([...DIRECTORY_KINDS])
  kind!: DirectoryKind;

  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  sweep!: string;

  @IsArray()
  @ArrayMaxSize(250)
  rows!: Record<string, unknown>[];
}

export class DirectoryFinishDto {
  @IsIn([...DIRECTORY_KINDS])
  kind!: DirectoryKind;

  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  sweep!: string;
}

export class DirectoryQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(32)
  bot?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  sort?: string;

  @IsOptional()
  @IsIn(['asc', 'desc'])
  dir?: 'asc' | 'desc';

  @IsOptional()
  @IsString()
  @MaxLength(20)
  type?: string;

  @IsOptional()
  @IsIn(['true', 'false'])
  started?: 'true' | 'false';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
