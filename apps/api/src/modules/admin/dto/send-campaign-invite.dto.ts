import { IsBoolean, IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class SendCampaignInviteDto {
  @ApiProperty({ enum: ['NO_CAMPAIGN', 'ALL_ACTIVE'] })
  @IsIn(['NO_CAMPAIGN', 'ALL_ACTIVE'])
  segment!: 'NO_CAMPAIGN' | 'ALL_ACTIVE';

  @ApiPropertyOptional({ description: 'Count recipients only; nothing is sent' })
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;

  @ApiPropertyOptional({ description: 'Max recipients for this run (default 200, cap 1000)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  limit?: number;
}
