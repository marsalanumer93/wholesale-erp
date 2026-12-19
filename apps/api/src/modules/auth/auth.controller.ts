import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import { IsEmail, IsOptional, IsString, MinLength, ValidateNested } from 'class-validator';
import { AuthService } from './auth.service';
import { AuthUser, ClientIp, CurrentUser, Public } from '../../common/auth/decorators';

class LoginDto { @IsEmail() email: string; @IsString() password: string }
class RefreshDto { @IsString() refreshToken: string }
class ForgotDto { @IsEmail() email: string }
class ResetDto { @IsString() token: string; @IsString() @MinLength(10) password: string }
class ChangePwDto { @IsString() currentPassword: string; @IsString() @MinLength(10) newPassword: string }
class AddressDto {
  @IsString() line1: string; @IsOptional() @IsString() line2?: string; @IsString() city: string;
  @IsString() state: string; @IsString() postalCode: string; @IsOptional() @IsString() country?: string;
}
class RegisterDto {
  @IsString() companyName: string; @IsEmail() email: string; @IsString() @MinLength(10) password: string;
  @IsString() firstName: string; @IsString() lastName: string; @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() taxId?: string; @ValidateNested() @Type(() => AddressDto) address: AddressDto;
}

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public() @Throttle({ default: { limit: 10, ttl: 60_000 } }) @Post('login') @HttpCode(200)
  login(@Body() b: LoginDto, @ClientIp() ip: string, @Req() req: any) {
    return this.auth.login(b.email, b.password, { ip, userAgent: req.headers['user-agent'] });
  }
  @Public() @Post('refresh') @HttpCode(200)
  refresh(@Body() b: RefreshDto, @ClientIp() ip: string, @Req() req: any) {
    return this.auth.refresh(b.refreshToken, { ip, userAgent: req.headers['user-agent'] });
  }
  @Public() @Post('logout') @HttpCode(204)
  logout(@Body() b: RefreshDto) { return this.auth.logout(b.refreshToken); }

  @Public() @Throttle({ default: { limit: 5, ttl: 60_000 } }) @Post('forgot-password') @HttpCode(202)
  async forgot(@Body() b: ForgotDto) { await this.auth.requestPasswordReset(b.email); return { ok: true }; }
  @Public() @Post('reset-password') @HttpCode(204)
  reset(@Body() b: ResetDto) { return this.auth.resetPassword(b.token, b.password); }

  @Public() @Throttle({ default: { limit: 5, ttl: 60_000 } }) @Post('register')
  register(@Body() b: RegisterDto) { return this.auth.registerBusiness(b); }

  @ApiBearerAuth() @Get('me')
  me(@CurrentUser() u: AuthUser) { return { ...u, permissions: [...u.permissions] }; }
  @ApiBearerAuth() @Post('change-password') @HttpCode(204)
  change(@CurrentUser() u: AuthUser, @Body() b: ChangePwDto) { return this.auth.changePassword(u.id, b.currentPassword, b.newPassword); }
}
