-- Runs once, on an empty data volume. The app database itself comes from POSTGRES_DB.
create extension if not exists vector;
create database queue; -- pg-boss jobs and health heartbeats
