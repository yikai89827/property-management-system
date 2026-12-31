import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { ResponseInterceptor } from './common/interceptors/response.interceptor';
import { bootstrapLicense } from './license/license-bootstrap';

async function bootstrap() {
  await bootstrapLicense();
  // 客户/流水等批量导入 JSON 常超过 Express 默认 100kb（公园华庭一期约 430 行 ≈ 250kb）
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false });
  app.useBodyParser('json', { limit: '10mb' });
  app.useBodyParser('urlencoded', { extended: true, limit: '10mb' });

  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );
  app.useGlobalInterceptors(new ResponseInterceptor());
  app.useGlobalFilters(new HttpExceptionFilter());
  app.enableCors({ exposedHeaders: ['X-Access-Token'] });

  const config = new DocumentBuilder()
    .setTitle('物业管理系统 API')
    .setDescription('多物业公司两级扩展的三端物业管理系统（接口声明 x-required-permissions 元数据）')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document);

  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? '0.0.0.0';
  await app.listen(port, host);
  const httpServer = app.getHttpServer();
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 70_000;
  // eslint-disable-next-line no-console
  console.log(`[server] listening on http://${host}:${port} (局域网可访问), swagger: /api/docs`);
}
void bootstrap();