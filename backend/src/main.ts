import * as dotenv from 'dotenv';
dotenv.config();

import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { ValidationPipe } from '@nestjs/common';



async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.useGlobalPipes(new ValidationPipe());
  const config = new DocumentBuilder()
    .setTitle('ResumeForge API')
    .setDescription('AI Resume Optimization Service')
    .setVersion('1.0')
    // .addApiKey({ type: 'apiKey', name: 'Authorization', in: 'header' }, 'Authorization')
    // .addCookieAuth('connect.sid')
    // .addServer(process.env.API_BASE_URL || 'http://localhost:3000', 'Development Server')
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('swagger', app, document);
  
  await app.listen(process.env.PORT ?? 3000);
}
bootstrap();
