import { IsString, IsUrl, IsOptional, IsBoolean, MinLength, MaxLength } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

// Admin moderation edit for user-created campaigns. Financial fields
// (totalSlots, creditPerTask, totalCost) are intentionally excluded: user
// campaigns are wallet-funded at creation, so changing them would break
// the funding/refund accounting.
export class UpdateUserCampaignDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(5)
  @MaxLength(120)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUrl()
  targetUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  proofInstructions?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requiresProof?: boolean;

  @ApiPropertyOptional({
    description: 'true = instant payout; false = review proof before paying credits',
  })
  @IsOptional()
  @IsBoolean()
  autoVerify?: boolean;
}
