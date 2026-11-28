FROM php:8.3-apache
RUN docker-php-ext-install pdo_mysql \
    && a2enmod rewrite headers \
    && groupadd -g 10001 jarvis && usermod -aG jarvis www-data \
    && mv "$PHP_INI_DIR/php.ini-production" "$PHP_INI_DIR/php.ini" \
    && printf "upload_max_filesize=25M\npost_max_size=30M\nexpose_php=Off\nsession.use_strict_mode=1\n" > "$PHP_INI_DIR/conf.d/jarvis.ini"
COPY apache.conf /etc/apache2/sites-available/000-default.conf
COPY src /var/www/src
COPY bin /var/www/bin
COPY public /var/www/html
RUN chown -R root:root /var/www && echo "ServerTokens Prod\nServerSignature Off" >> /etc/apache2/conf-enabled/security.conf
