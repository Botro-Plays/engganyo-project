import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const TELEGRAM_ADMIN_COMMAND_TYPES = [
  'ANNOUNCEMENT_GET',
  'BLOCKLIST_ADD',
  'BLOCKLIST_REMOVE',
  'BLOCKLIST_IMPORT',
  'WHITELIST_UPDATE',
  'WHITELIST_CLEAR',
  'SYSTEM_SET_REDUCED',
  'SYSTEM_CLEAR_CACHES',
  'SYSTEM_DB_BACKUP_TO_OWNERS',
  'ANNOUNCEMENT_OPTIONS_GET',
  'ANNOUNCEMENT_DELIVERY_GET',
  'ANNOUNCEMENT_CREATE',
  'ANNOUNCEMENT_UPDATE_CONTENT',
  'ANNOUNCEMENT_SET_AUDIENCE',
  'ANNOUNCEMENT_SET_MENTION',
  'ANNOUNCEMENT_DELETE',
  'ANNOUNCEMENT_SEND_NOW',
  'USERBOT_LIST',
  'USERBOT_DEFAULTS_GET',
  'USERBOT_DEFAULTS_SET',
  'USERBOT_START_LOGIN',
  'USERBOT_SUBMIT_CODE',
  'USERBOT_SUBMIT_PASSWORD',
  'USERBOT_REMOVE',
  'USERBOT_ACCOUNT_UPDATE',
  'USERBOT_SYNC_PROFILE',
  'USERBOT_HEALTH',
  'USERBOT_PROXY_TEST',
  'USERBOT_PROXIES_GET',
  'USERBOT_PROXIES_SET',
  'SOCIAL_POST_SEND',
  'SOCIAL_TG_CHATS',
] as const;
export type TelegramAdminCommandType = (typeof TELEGRAM_ADMIN_COMMAND_TYPES)[number];

const MAX_SAFE_ID = Number.MAX_SAFE_INTEGER;

export class TelegramAdminCommandRequestDto {
  @IsIn([...TELEGRAM_ADMIN_COMMAND_TYPES])
  type!: TelegramAdminCommandType;

  @IsOptional()
  @IsObject()
  params?: Record<string, unknown>;

  @IsString()
  @IsNotEmpty()
  @MaxLength(96)
  requestKey!: string;
}

export class TelegramAdminClaimDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  workerId!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  limit?: number;
}

export class TelegramAdminCompleteDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  commandId!: string;

  @IsUUID()
  claimToken!: string;

  @IsOptional()
  @IsObject()
  result?: Record<string, unknown>;
}

export class TelegramAdminFailDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  commandId!: string;

  @IsUUID()
  claimToken!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  error!: string;
}

export class TelegramAdminCommandsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_SAFE_ID)
  offset?: number;
}
