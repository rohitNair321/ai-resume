import { IsNumber, IsString, ValidateNested } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';

class MetaDto {
  @ApiProperty()
  @IsString()
  tool: string;

  @ApiProperty()
  @IsString()
  tone: string;

  @ApiProperty()
  @IsString()
  intensity: string;
}

class CandidateDto {
  @ApiProperty()
  @IsString()
  targetRole: string;

  @ApiProperty()
  @IsNumber()
  yearsOfExperience: number;

  @ApiProperty()
  @IsString()
  companyType: string;
}

class ExperienceDto {
  @ApiProperty()
  @IsString()
  content: string;
}

export class OptimizeExperienceDto {
  @ApiProperty({ type: MetaDto })
  @ValidateNested()
  @Type(() => MetaDto)
  meta:MetaDto;

  @ApiProperty({ type: CandidateDto })
  @ValidateNested()
  @Type(() => CandidateDto)
  candidate: CandidateDto;

  @ApiProperty({ type: ExperienceDto })
  @ValidateNested()
  @Type(() => ExperienceDto)
  experience: ExperienceDto;
}
