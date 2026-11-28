<?php
require __DIR__ . '/../src/bootstrap.php';
start_session();
if (current_admin()) audit('logout');
session_unset(); session_destroy();
header('Location: /login.php');
