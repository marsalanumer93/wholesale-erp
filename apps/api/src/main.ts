import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';

/** Decimal values serialize as strings ("12.5000") so money never passes through floats. */
export async function createApp() {
  const app = await NestFactory.create(AppModule, { rawBody: true, bufferLogs: false });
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

async function bootstrap() {
  const app = await createApp();
  const port = Number(process.env.PORT ?? 4000);
  await app.listen(port);
  Logger.log(`API on http://localhost:${port}/api/v1 — docs at /api/docs`, 'Bootstrap');
}
if (require.main === module) bootstrap();
