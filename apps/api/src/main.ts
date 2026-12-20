import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';

/** Decimal values serialize as strings ("12.5000") so money never passes through floats. */
export async function createApp() {
  assertProductionConfig();
  const app = await NestFactory.create(AppModule, { rawBody: true, bufferLogs: false });
  // Browser traffic arrives through the Next.js proxy (and usually a load balancer). Trust private-network hops so
  // req.ip is the real client: rate limits and audit/login history are per user, not per proxy.
  app.getHttpAdapter().getInstance().set('trust proxy', process.env.TRUST_PROXY ?? 'loopback, linklocal, uniquelocal');
  app.use(helmet());
  app.enableCors({ origin: (process.env.CORS_ORIGINS ?? process.env.APP_URL ?? 'http://localhost:3000').split(','), credentials: true });
  app.setGlobalPrefix('api/v1', { exclude: ['health'] });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidUnknownValues: false }));
  app.enableShutdownHooks();
  const doc = new DocumentBuilder()
    .setTitle('Wholesale ERP API').setDescription('Wholesale e-commerce, inventory, purchasing, sales and accounting').setVersion('1.0')
    .addBearerAuth().build();
  SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, doc), { jsonDocumentUrl: 'api/docs-json' });
  return app;
}

/** Refuse to boot in production with placeholder or weak secrets. */
function assertProductionConfig() {
  if (process.env.NODE_ENV !== 'production') return;
  const secret = process.env.JWT_ACCESS_SECRET ?? '';
  if (secret.length < 32 || /change[-_]?me/i.test(secret)) throw new Error('JWT_ACCESS_SECRET must be a random value of at least 32 characters in production');
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
}

async function bootstrap() {
  const app = await createApp();
  const port = Number(process.env.PORT ?? 4000);
  await app.listen(port);
  Logger.log(`API on http://localhost:${port}/api/v1 — docs at /api/docs`, 'Bootstrap');
}
if (require.main === module) bootstrap();
